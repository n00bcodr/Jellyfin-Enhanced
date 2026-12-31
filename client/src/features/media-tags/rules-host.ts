import type { LanguageConfig, LanguageSettings, MediaLanguage } from './types/language/media-language';
import type { RatingConfig, RatingSettings, RatingSources } from './types/ratings/rating-sources';
/** Only the legacy host surface consumed by this rule slice. Values remain untrusted at rule inputs. */
export interface TagRulesBridge {
    /** The settings registry, read only through settingsUi() (host.ts), for the facade below (step C4). */
    internals?: { enhancedUi?: import('./public-api').MediaTagsSettingsUi };
    mediaTagsSettingsUi?: import('./public-api').MediaTagsSettingsUiFacade;
    statusVocabulary?: typeof import('./types/status/status-vocabulary').statusVocabulary;
    core?: {
        mediaLanguage?: MediaLanguage;
        tagLook?: import('./layout/tag-look').TagLook;
        tagLayout?: import('./layout/tag-layout').TagLayout;
        lifecycle?: Pick<import('../../core/lifecycle').Lifecycle, 'register'>;
        ui?: {
            injectCss(id: string, css: string): unknown;
            isScrolling?(): boolean;
        };
        dom?: {
            afterNextPaint(callback: () => void): unknown;
        };
        tagRenderer?: {
            isIgnoredContext(element: HTMLElement): boolean;
        };
        tagScopes?: {
            excludes(group: string, element: HTMLElement): boolean;
        };
        tagHidden?: import('./pipeline/tag-hidden').TagHidden;
        tagText?: import('./pipeline/tag-text').TagText;
        tagImages?: import('./pipeline/tag-images').TagImages;
    };
    currentSettings?: LanguageSettings & RatingSettings & import('./layout/layout-rules').LayoutDocument;
    pluginConfig?: LanguageConfig & RatingConfig & import('./layout/layout-rules').LayoutDocument;
    session?: {
        getUserId?(): string | null;
        getServerId?(): string | null;
        getEpoch?(): unknown;
        onUserChange?(name: string, callback: () => void): unknown;
    };
    tagCacheStore?: import('./layout/poster-colours').PosterColourStore;
    tagPosterColours?: import('./layout/poster-colours').PosterColours;
    statusTagBackdrop?: import('./types/status/backdrop/painter').StatusTagBackdrop;
    tagPipeline?: Pick<import('./pipeline/contract').PipelineApi, 'scanIfDue'>;
    cdn: {
        flagSvg(code: string): string;
        url?(bucket: string, file: string): string;
    };
    t(key: string, values?: {
        tags: string;
    }): string;
    ratingSources?: RatingSources;
    normalizeOfficialRating?(text: string): unknown;
    saveUserSettings?: import('./layout/tag-look').LookHost['saveUserSettings'];
    reinitializeTagLayout?(): unknown;
}
export function tagRulesHost(): TagRulesBridge {
    const host: Window & {
        JellyfinEnhanced?: TagRulesBridge;
    } = window;
    if (!host.JellyfinEnhanced)
        throw new Error('Jellyfin Enhanced must load before tag rules');
    return host.JellyfinEnhanced;
}
/** What this user picked in Jellyfin's display settings, for its texts or for its dates. */
export function savedLanguage(bridge: TagRulesBridge, setting: 'language' | 'datetimelocale'): string | null {
    try {
        const id = bridge.session?.getUserId?.();
        return id ? localStorage.getItem(`${id}-${setting}`) : null;
    }
    catch { return null; /* Browser storage may be disabled. */ }
}
export function localeCandidates(bridge: TagRulesBridge): unknown[] {
    return [savedLanguage(bridge, 'language'), bridge.currentSettings?.displayLanguage, document.documentElement?.getAttribute('lang')];
}
export function posterScope(bridge: TagRulesBridge): string {
    const host: Window & {
        ApiClient?: {
            serverId?(): string;
            getCurrentUserId?(): string;
        };
    } = window;
    const server = bridge.session?.getServerId?.() || host.ApiClient?.serverId?.() || '';
    const user = bridge.session?.getUserId?.() || host.ApiClient?.getCurrentUserId?.() || '';
    return server && user ? `${server}:${user}` : '';
}
interface LookApiClient {
    serverId?: string | (() => string);
    _serverInfo?: {
        Id?: string;
    };
    getCurrentUserId?(): string;
    getPluginConfiguration(id: string): Promise<{
        TagLookItemOverrides?: unknown;
    }>;
    getUrl(path: string): string;
    ajax(options: {
        type: string;
        url: string;
        data: string;
        contentType: string;
        dataType: string;
    }): ReturnType<import('./layout/tag-look').ItemLookApi['patch']>;
}
export function lookApiClient(): LookApiClient {
    const host: Window & {
        ApiClient?: LookApiClient;
    } = window;
    if (!host.ApiClient)
        throw new Error('Jellyfin client is unavailable');
    return host.ApiClient;
}
export function captureTagSession(bridge: TagRulesBridge): () => boolean {
    const identity = () => {
        try {
            const client = lookApiClient();
            const server = (typeof client.serverId === 'function' ? client.serverId() : client.serverId) || client._serverInfo?.Id;
            return `${server || ''}|${client.getCurrentUserId?.() || ''}`;
        }
        catch {
            return '|';
        }
    };
    const owner = identity();
    const epoch = bridge.session?.getEpoch?.();
    return () => owner === identity() && epoch === bridge.session?.getEpoch?.();
}
