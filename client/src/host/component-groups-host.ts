// The loader's component-group globals and types (client/src/bootstrap/loader/, built into js/plugin.js). Kept out of
// bootstrap-pages-host.ts, which the standalone pages also bundle: what only the loader needs stays out of them.
import type { AnswerFirst } from '../core/answer-first';
import type { OpeningPage } from '../core/api/give-way';
import { isRecord } from '../bootstrap/loader/keys';

/** The pace of a group load: see client/src/bootstrap/loader/group-loader.ts `ensure`. */
export type GroupPace = 'boot' | 'background' | 'now';
/** How a group load is asked for: see client/src/bootstrap/loader/group-loader.ts `ensure`. */
export interface GroupLoadOptions { pace?: GroupPace; prefetch?: boolean }
/** `JE.loader`: the component-group loader, for features and automation. */
export interface ComponentGroupLoader {
    ensure(ids: string | readonly string[], options?: GroupLoadOptions): Promise<void>;
    state(): Record<string, 'loading' | 'ready'>;
    needed(address?: string): string[];
    settled(): Promise<void>;
    /** Opens a page that loads on demand; resolves whether the page was asked to show. */
    openPage(id: string, resolveShow: () => (() => unknown) | null | undefined): Promise<boolean | null>;
    /** Starts loading a page the user is about to open, in idle time. */
    prefetch(id: string): void;
    /** Resolves when Jellyfin's first posters of this page load are on the screen; null when they are, or none are waited for. */
    firstView(): Promise<void> | null;
    /** Resolves when every feature the boot starts has started; null when they have. */
    starting(): Promise<void> | null;
    catalog(): {
        readonly groups: Readonly<Record<string, { readonly exports?: readonly string[]; readonly exportGroups?: Readonly<Record<string, readonly string[]>> }>>;
        readonly initializers: readonly (readonly [group: string, path: string, ...rest: unknown[]])[];
        readonly pages: readonly { readonly group: string; readonly flag: string; readonly delivery: string; readonly tab: readonly (string | null | undefined)[]; readonly marker: string }[];
    };
}
/** What the loader's group rules use of enhanced/helpers.js and core/navigation.js once "core" has run. */
export interface LoaderHelpers {
    isActiveTabContainer?(element: Element): boolean;
    observeTabContainers?(id: string, selector: string, callback: (matches?: NodeListOf<Element>) => void,
        options?: { passMatches?: boolean }): { teardown(): void } | undefined;
}
export interface LoaderCore { navigation?: { onNavigate?(callback: () => void): unknown; replayViewShow?(view: Element): void }; api?: { manager: { clearCache(): void }; pageOpens?(state: OpeningPage): void; pageAwaits?(): () => void }; answerFirst?: Pick<AnswerFirst, 'busy'>; ui?: { skeletonGrid?(count: number, options?: { label?: string }): HTMLElement } }

/** Bundle globals are written by Features/Platform/Services/ClientScriptBundle.cs. */
interface BundleWindow extends Window {
    __JE_BUNDLE_MODULES?: unknown;
    __JE_BUNDLE_TOTAL?: unknown;
    __JE_BUNDLE_PROGRESS?: number;
    __JE_BUNDLES?: Record<string, unknown>;
    JE?: unknown;
    __JE_OTHER_BUILD?: string;
}

/** The build the server runs, when this file was brought into a page of another one (Features/Platform/Services/OtherBuildScript.cs); '' otherwise. */
export const broughtIntoOldPage = (): string => (window as BundleWindow).__JE_OTHER_BUILD ?? '';
/** A cache key as the server sends it (`/JellyfinEnhanced/cache-key`): a proxy or a sign-in page can answer with success and HTML. */
export const isCacheKey = (text: string): boolean => /^[\w.-]{1,64}$/.test(text);
/** Whether that is what the server sent, with success, in place of a script of this page's build. */
export const standsInForOldScript = (text: string): boolean => text.includes('__JE_OTHER_BUILD');

/** What one bundle script defined for a group: its module functions and how many it announced. */
export interface DefinedBundle { modules: unknown; total: unknown }

/** Forget a previous whole bundle's module list before the script that defines the next one is requested. */
export function resetBundleGlobals(): void {
    (window as BundleWindow).__JE_BUNDLE_MODULES = undefined;
}
/** Take the whole bundle's module list exactly once; the functions are single-use. */
export function takeBundle(): DefinedBundle {
    const host: BundleWindow = window;
    const bundle = { modules: host.__JE_BUNDLE_MODULES, total: host.__JE_BUNDLE_TOTAL };
    delete host.__JE_BUNDLE_MODULES;
    return bundle;
}
/** Take what a group bundle (bundle.js?g=...) defined for each of these groups, exactly once. */
export function takeGroupBundles(ids: readonly string[]): Record<string, DefinedBundle | undefined> {
    const defined = (window as BundleWindow).__JE_BUNDLES ?? {};
    const taken: Record<string, DefinedBundle | undefined> = Object.create(null);
    for (const id of ids) {
        const bundle = defined[id];
        taken[id] = isRecord(bundle) && 'modules' in bundle && 'total' in bundle
            ? { modules: bundle.modules, total: bundle.total } : undefined;
        delete defined[id];
    }
    return taken;
}
/** window.__JE_BUNDLE_PROGRESS counts the modules run since the page loaded. */
export function countBundleModule(): void {
    const host: BundleWindow = window;
    host.__JE_BUNDLE_PROGRESS = Math.max(0, host.__JE_BUNDLE_PROGRESS || 0) + 1;
}
/**
 * `window.JE` names the plugin for scripts outside JE (and JE's own custom-tab pages), unless the page has a
 * `window.JE` of its own.
 */
export function aliasNamespace(namespace: object): void {
    const host: BundleWindow = window;
    if (!host.JE) host.JE = namespace;
}
