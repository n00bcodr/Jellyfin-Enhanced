import type { ObserveTabContainers } from '../shared/tab-container';
import type { CatchRuntime } from './types';
import type { SocialApi, SocialSession, RequestOptions } from '../activity/public-api';
import type { Live } from '../../core/live';
import type { WindowStep } from '../../core/ui/window-step';
import { featureContext, type FeatureContext } from '../../host/context';
export interface CatchHost {
 pluginConfig?: {CatchUpEnabled?: boolean; CatchUpUseCustomTabs?: boolean; CatchUpUseNativeTab?: boolean};
 themer?: {activeTheme?: {key?: string} | null; getThemeVariables(): {primaryAccent?: string; panelBg?: string; secondaryBg?: string; textColor?: string}};
 internals: {catchUp?: CatchRuntime}; session?: SocialSession; live?: Live;
 t(key: string, params?: Record<string, string | number>): string; toast(message: string, duration?: number, options?: { failed?: boolean }): void;
 core: {api: {jf(path: string, options?: RequestOptions): Promise<unknown>; plugin(path: string, options?: RequestOptions): Promise<unknown>}; ui?: {swallowTvBack?(): void; windowStep?: WindowStep}};
 helpers: {isActiveTabContainer(node: HTMLElement): boolean; observeTabContainers: ObserveTabContainers<unknown>};
 nativeTabs: {register(id: string, title: string, mount: (panel: HTMLElement) => void, icon: string): void};
 catchUpPage?: {injectStyles(): void; renderPage(container?: HTMLElement): void; prepare(): void; leave(): void};
}
interface CatchWindow extends Window {JellyfinEnhanced?: CatchHost; JE?: CatchHost; ApiClient?: SocialApi; Emby?: {Page?: {showItem(id: string): void}}}
/** catchup's own slots (frontend.md §2.3): the facade it publishes on JE and its JE.internals slot. */
export type CatchupOwn = Pick<CatchHost, 'catchUpPage'> & CatchHost['internals'];
/** catchup reads no other feature's facade. */
export type CatchupPeers = Record<never, never>;
export type CatchupContext = FeatureContext<CatchupOwn, CatchupPeers, CatchHost>;
/** `ctx` is undefined when the script loads before Jellyfin Enhanced (the entries then do nothing, as before). */
export function catchupHost() {
 const host: CatchWindow = window, JE = host.JellyfinEnhanced;
 const ctx: CatchupContext | undefined = JE && featureContext<CatchupOwn, CatchupPeers, CatchHost>('catchup', JE, {
  facades: ['catchUpPage'],
  internalSlots: ['catchUp'],
  internalsObject: () => JE.internals ??= {},
 });
 return {host, ctx, getApi: () => host.ApiClient, Emby: host.Emby};
}
