import type { Live } from '../../core/live';
import type { PageLoader } from '../shared/standalone-page';
import type { ObserveTabContainers } from '../shared/tab-container';
import type { Page, PublicPage } from './types';
import { featureContext, type FeatureContext } from '../../host/context';
export interface DownloadsApi {
 getUrl(path:string,query?:Record<string,string|number>):string;getCurrentUserId():string;serverAddress?():string;accessToken?():string;serverId?:string|(()=>string);
 ajax(options:{type:string;url:string;dataType:string;headers:Record<string,string>}):Promise<unknown>;
}
export interface DownloadsHost {
 live?:Live;loader?:PageLoader;
 internals:{requestsPage?:Partial<Page>};downloadsPage:PublicPage;initializeDownloadsPage():void;
 /** The pending count and request-updates count on the Requests tab, while the administrator has either on. */
 requestsTabBadge?:{refresh():Promise<void>|void;settingChanged():void};
 currentSettings?:{requestsStatusBadgeEnabled?:boolean};
 pluginConfig?:{DownloadsPageEnabled?:boolean;DownloadsUseCustomTabs?:boolean;DownloadsUseNativeTab?:boolean;DownloadsTabBadgeEnabled?:boolean;DownloadsTabBadgeAccent?:boolean;DownloadsStatusBadgeEnabled?:boolean;DownloadsStatusBadgeAccent?:boolean;DownloadsUsePluginPages?:boolean;DownloadsPagePollingEnabled?:boolean;DownloadsPollIntervalSeconds?:number;DownloadsPageShowIssues?:boolean;DownloadsShowHistory?:boolean;ShowDownloadsInRequests?:boolean;JellyseerrEnabled?:boolean;ArrLinksEnabled?:boolean;JellyseerrUrl?:string;JellyseerrShowDetailPageLink?:boolean};
 session?:{checkNow?(reason:string):void;getEpoch():number;isCurrent(epoch:number):boolean;onUserChange(name:string,callback:()=>void):unknown};
 t(key:string,params?:Record<string,string|number>):string;toast?(message:string,duration?:number,options?:{failed?:boolean}):void;escapeHtml(value:unknown):string;
 cdn:{selfhst(path:string):string};themer?:{getThemeVariables():{primaryAccent?:string}};
 helpers:{clearAvatarObjectUrlCache(force?:boolean):void;hydrateAvatarImages(container:Element):void;isAdmin():boolean;isActiveTabContainer(element:HTMLElement):boolean;onSidebarRebuilt(name:string,selector:string,callback:()=>void):unknown;onNavigate?(callback:()=>void):()=>void;observeTabContainers:ObserveTabContainers<unknown>};
 nativeTabs:{register(name:string,title:string,callback:(panel:HTMLElement)=>void,icon:string):void};
 core:{api:{manager?:{clearCacheMatching?(pattern:string):void};plugin(path:string,options?:{method?:string;headers?:Record<string,string>;body?:unknown;skipRetry?:boolean;skipCache?:boolean;timeoutMs?:number;signal?:AbortSignal;priority?:string;givesWay?:boolean}):Promise<unknown>};ui:{isTvLayout():boolean;skeletonGrid(count:number):HTMLElement;injectCss(id:string,css:string):void};navigation:{onNavigate(callback:()=>void):()=>void};lifecycle:{register(name:string):{track<T extends number|AbortController|(()=>void)>(resource:T):T;untrack(resource:number|AbortController|(()=>void)):void}}};
}
export interface DownloadsWindow extends Window {JellyfinEnhanced?:DownloadsHost;ApiClient?:DownloadsApi;Emby?:{Page?:{showItem(id:string):void}};Dashboard?:{confirm?(text:string,title:string,callback:(ok:boolean)=>void):void}}
/** downloads' own slots (frontend.md §2.3): the facades it publishes on JE and its JE.internals slot. */
export type DownloadsOwn = Pick<DownloadsHost,'downloadsPage'|'initializeDownloadsPage'|'requestsTabBadge'> & DownloadsHost['internals'];
/** Other features' facades downloads reads, read at call time (their owners may load later or not at all). */
export interface DownloadsPeers {
 jellyseerrAPI:{resolveJellyseerrBaseUrl?():string;fetchAdvancedRequestData?(mediaType:string):Promise<unknown>;fetchTvShowDetails?(tmdbId:number):Promise<unknown>;checkUserStatus?(options?:{again?:boolean}):Promise<unknown>;canSetRequestUser?():boolean};
 /** The Seerr request dialog, for "Approve with options": a stand-in until its group loads, which ensureLoaded loads. */
 jellyseerrModal:SeerrRequestDialog;
 hiddenContent:{filterRequestItems<T>(items:T[]):T[]};
 jellyseerrIssueReporter:{showReportModal(id:string,title:string,type:string,backdropUrl:string|null,item:null):void};
}
export interface RequestDialog {modalElement:HTMLElement;show(standIn?:RequestDialog):void;close?():void}
export interface SeerrRequestDialog {
 ensureLoaded?():Promise<void>;
 /** `loading`: placeholders until another dialog takes its place (`show(standIn)`). */
 create?(options:{title:string;subtitle:string;bodyHtml:string;buttonText?:string;loading?:boolean;onSave(modal:HTMLElement,button:HTMLButtonElement,close:()=>void):unknown;onClose?():void}):RequestDialog;
 createAdvancedOptionsHTML?(prefix:string,options?:{showUser?:boolean;isAnime?:boolean}):string;
 populateAdvancedOptions?(modal:HTMLElement,data:unknown,prefix:string,is4k?:boolean,preset?:{serverId?:number|undefined;profileId?:number|undefined;rootFolder?:string|undefined;tags?:readonly number[]|undefined;userId?:number|undefined;requestedFor?:{jellyfinUserId:string|null;name:string}|undefined},options?:{isAnime?:boolean}):void;
 isAnimeMedia?(details:unknown):boolean;
 readAdvancedOptions?(root:ParentNode,prefix:string):object|null;
}
export type DownloadsContext = FeatureContext<DownloadsOwn,DownloadsPeers,DownloadsHost>;
export function downloadsHost() {
 const host:DownloadsWindow=window;
 const JE=host.JellyfinEnhanced;
 if(!JE) throw new Error('Downloads loaded before Jellyfin Enhanced');
 const ctx:DownloadsContext=featureContext<DownloadsOwn,DownloadsPeers,DownloadsHost>('downloads',JE,{
  facades:['downloadsPage','initializeDownloadsPage','requestsTabBadge'],
  internalSlots:['requestsPage'],
  internalsObject:()=>JE.internals ||= {},
 });
 // The loader populates this one object in the declared eight-entry order.
 const P=ctx.own.requestsPage ||= {};
 return {JE,P:P as Page,host,ctx,getApi:()=>{if(!host.ApiClient)throw new Error('API client unavailable');return host.ApiClient;}};
}
