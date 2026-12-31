import { isHomeAddress } from '../shared/tab-container';
import type { PageLoader } from '../shared/standalone-page';
import type { ObserveTabContainers } from '../shared/tab-container';
import { featureContext, type FeatureContext } from '../../host/context';
import type { AnswerFirst, StillSaving } from '../../core/answer-first';
import type { Live } from '../../core/live';
import type { WindowStep } from '../../core/ui/window-step';
import type { HomeSurfaceApi, HomeSurface } from './home-model';
import type { PageSurface } from './page-model';
import type { HiddenDocument, HiddenItem, ListedItem, Settings, AdminUser } from './model';
export interface DialogOptions { surface?: string; showEpisodeChoice?: boolean;
 /** In place of putting the title on the list as it was given. */
 onChooseEverywhere?(): void; onChooseScoped?(): void; onChooseShow?(): void }
/** A title as a button knows it: its Jellyfin ID, its TMDB ID with its media type, or both. */
export interface HiddenTitle { itemId?: string | null | undefined; tmdbId?: string | number | undefined; mediaType?: string | undefined }
export interface HiddenDataSurface {
 hiddenIdSet: Set<string>; hiddenIdsByScope: Map<string, Set<string>>;
 normalizeId(id: unknown): string;
 getHiddenData(): HiddenDocument;
 assertWritable():void;
 /** True, after telling the user why, when an edit must be refused because the list is not loaded. */
 refuseEditIfNotLoaded():boolean;
 captureItemIntent(itemId:string):{current():boolean};
 isLoadOk():boolean;
 /** When the Spoiler Guard changed last on this page, or 0: Jellyfin's pictures have been others since (page-model.ts asGuardedNow). */
 guardChangedAt:number;
 /** The stored list is damaged: the server refuses it until it is repaired, or started anew by its owner. */
 isDamaged():boolean; startAnew():Promise<boolean>;
 /** Asks the person where they stand, after saying `why`, to start the list anew: with Hidden Content off it has no page. */
 offerAnew(why:string):Promise<boolean>;
 /** Whether a refusal says so; the first one is told to the person. */
 noteDamage(refusal:unknown,asked:{current():boolean}):Promise<boolean>;
 askIfMissing():void;
 getSettings(): Settings;
 rebuildSets(): void; shouldFilterSurface(surface: string): boolean; emitChange(): void;
 refresh(): Promise<boolean>; takeStored(document: unknown): void; markScopedHidden(id: string, scope?: string, storedOnly?: boolean, written?: HiddenItem): void;
 isHidden(id: unknown): boolean; isHiddenByTmdbId(id: unknown, mediaType?: unknown): boolean;
 hideItem(item: HiddenItem): void; unhideItem(id: string): boolean; unhideTitle(title: HiddenTitle): boolean; updateSettings(settings: Partial<Settings>): void;
 getAllHiddenItems(): ListedItem[]; getHiddenCount(): number;
 filterJellyseerrResults<T extends {id?: unknown; tmdbId?: unknown; mediaType?: unknown}>(items: T[], surface: string): T[];
 filterCalendarEvents<T extends {tmdbId?: unknown; type?: unknown; itemId?: unknown; title?: string}>(items: T[]): T[];
 filterRequestItems<T extends {tmdbId?: unknown; type?: unknown; jellyfinMediaId?: unknown}>(items: T[]): T[];
 unhideAll(): void; resetFromUserConfig(): void;
 rebaseOnto(stored: HiddenDocument): {merged: HiddenDocument; saved(): HiddenDocument};
 /** The stored list as this session last read or wrote it: to show and match by, and as its text is stored (null: not known). */
 storedList(): HiddenDocument; storedText(): HiddenDocument | null;
 debouncedSave(): void; flushPendingSave(): Promise<void>;
 fetchHiddenContentUsers(): Promise<AdminUser[] | null>;
 fetchUserHiddenItemsForAdmin(userId: string): Promise<ListedItem[] | null>;
 adminUnhideForUser(userId: string, keys: string[]): Promise<boolean>;
 adminHideForUser(userId: string, items: HiddenItem[]): Promise<number | false>;
 clearConfirmationSuppression(): void;
 showUndoToast(name: string, key: string, undo?:()=>void): void;
 refreshNativeCardVisibility(): void; restoreNativeCardsForIds(ids: Set<string>): void;
 confirmAndHide(item: HiddenItem, callback?: () => void, options?: DialogOptions): void;
 addLibraryHideButtons(): void; addLibraryHideButtonsSoon(): void; removeLibraryHideButtons(): void;
 getCardSurface(card: HTMLElement): string | null; getCardItemId(card: HTMLElement): string | null;
 isHiddenOnSurface(id: string, surface: string): boolean;
 rememberShow(itemId: string, seriesId: string): void; getCardShow(card: HTMLElement, itemId: string): string | null | undefined;
 askForCardShow(card: HTMLElement, itemId: string): void; onShowsLearnt(told: () => void): void;
 filterNativeCards(): void; filterAllNativeCards(): void; setupNativeObserver(): void;
 injectCSS(): void; showManagementPanel(): void; createItemCard(item: HiddenItem, onNavigate?: () => void): HTMLElement;
}
export interface HiddenHost {
 internals?: { hiddenContentRuntime?: Runtime; features?:Partial<HomeSurfaceApi>; hiddenContent?: Partial<HiddenDataSurface>; hiddenContentPage?: Partial<PageSurface> };
 hiddenContent: Omit<HiddenDataSurface,'addLibraryHideButtonsSoon'|'hiddenIdSet'|'hiddenIdsByScope'|'takeStored'|'normalizeId'|'getHiddenData'|'rebuildSets'|'shouldFilterSurface'|'emitChange'|'resetFromUserConfig'|'debouncedSave'|'refreshNativeCardVisibility'|'restoreNativeCardsForIds'|'getCardSurface'|'getCardItemId'|'getCardShow'|'askForCardShow'|'onShowsLearnt'|'rememberShow'|'filterAllNativeCards'|'setupNativeObserver'|'injectCSS'|'assertWritable'|'refuseEditIfNotLoaded'|'isDamaged'|'guardChangedAt'|'startAnew'|'offerAnew'|'noteDamage'|'askIfMissing'|'captureItemIntent'|'rebaseOnto'|'storedList'|'storedText'>;
 hiddenContentPage: Pick<PageSurface,'showPage'|'hidePage'|'renderForCustomTab'|'renderPage'|'injectStyles'> & {initialize():void};
 initializeHiddenContentPage?:()=>void;
 live?: Live; stillSaving?: StillSaving; initialized?: boolean; loader?: PageLoader & {ensure(groups:readonly string[]):Promise<void>};
 pluginConfig?:{HiddenContentEnabled?:boolean;HiddenContentAdmin?:boolean;JellyseerrEnabled?:boolean;HiddenContentUsePluginPages?:boolean;HiddenContentUseCustomTabs?:boolean;HiddenContentUseNativeTab?:boolean};
 core:{answerFirst?:AnswerFirst;dom?:{afterNextPaint(callback:()=>void):unknown};api:{fetch(url:string):Promise<unknown>};ui:{skeletonGrid(count:number,options:{minWidth:string;height:string;label:string}):HTMLElement;swallowTvBack?():void;windowStep?:WindowStep;isTvBackKey?(event:Event):boolean;isTvLayout?():boolean;rememberFocus?():()=>void};lifecycle?:{register(name:string):{addListener(target:EventTarget,type:string,listener:(event:Event)=>void):void}}};
 nativeTabs:{register(id:string,title:string,mount:(panel:HTMLElement)=>void,icon:string):void};
 currentSettings:{removeContinueWatchingEnabled?:boolean};
 /** `removePresses`: the presses whose menus are still to come, as chrome's `RemovePress` says. */
 state:{removeContext:{itemId:string;surface:string|null;card?:HTMLElement;ts:number}|null;removePresses?:{itemId:string|null;ts:number;read?:boolean}[]};
 addRemoveButton?:()=>void;addMultiSelectRemoveButton?:()=>void;
 detectCardSurface(el:Element|null):HomeSurface|null;
 initializeHiddenContent?: () => void;
 homeRemoval?: HomeRemovalFacade;
 jellyseerrAPI?: {search(term:string,page?:number,options?:{throwOnError?:boolean}):Promise<unknown>;fetchMovieDetails(id:number):Promise<unknown>;fetchTvShowDetails(id:number):Promise<unknown>};
 jellyseerrMoreInfo?: {open(id:number,type:string):void};
 userConfig: { hiddenContent?: unknown };
 session?: {checkNow?(reason?:string):unknown; getEpoch():number; isCurrent(epoch:number):boolean; onUserChange(name:string,fn:()=>void):()=>void; userScopedKey(base:string):string};
 helpers: {isAdmin():boolean|null;onSidebarRebuilt(name:string,selector:string,callback:()=>void):void;observeTabContainers:ObserveTabContainers<void>;isActiveTabContainer(container:Element):boolean; addCSS?(id:string,css:string):void;
 debounce(callback:()=>void, delay:number):()=>void;
 onViewPage(callback:()=>void):(()=>void)|void;
 onBodyMutation(name:string,callback:(mutations:MutationRecord[])=>void,options?:{priority?:number;outsideCards?:boolean}):{unsubscribe():void}|void;
 getItemCached?(id:string,options:{userId:string|null}):Promise<unknown> };
 detectCardRowSurface(card:Element):HomeSurface|null;
 themer?: {activeTheme?:{key?:string}|null;getThemeVariables():{secondaryBg?:string;primaryAccent?:string;blur?:string;textColor?:string;panelBg?:string}};
 t(key:string, replacements?:Record<string,string|number>):string;
 escapeHtml(value:string):string;
 toast?(message:string,duration?:number,options?:{failed?:boolean;unseen?:boolean}):HTMLElement|null|void;
}
interface AjaxOptions { type:'GET'|'POST'; url:string; dataType?:'json'; data?:string; contentType?:string; headers?:Record<string,string> }
interface Api {accessToken?():string; getDisplayPreferences(id:string,userId:string,client:string):Promise<unknown>; getCurrentUserId():string|null; getUrl(path:string,query?:Record<string,string|number|boolean|null>):string; getItem(userId:string|null,id:string):Promise<unknown>; ajax(options:AjaxOptions):Promise<unknown> }
const browser: Window & { JellyfinEnhanced?:HiddenHost; ApiClient?:Api;Dashboard?:{alert(message:string):void}}=window;
if (!browser.JellyfinEnhanced || !browser.ApiClient) throw new Error('Hidden Content host unavailable');
export const host={ JellyfinEnhanced:browser.JellyfinEnhanced, Dashboard:browser.Dashboard };
/** Resolve transport when an operation starts, never when an entry bundle loads. */
export function getApi():Api {
 const api=browser.ApiClient; if(!api)throw new Error('Hidden Content API unavailable'); return api;
}
/** Each property lives in the host registry; importing this adapter creates no state owner. */
export function registry(JE:HiddenHost, name:'features'): HomeSurfaceApi;
export function registry(JE:HiddenHost, name:'hiddenContent'): HiddenDataSurface;
export function registry(JE:HiddenHost, name:'hiddenContentPage'): PageSurface;
export function registry(JE:HiddenHost, name:'hiddenContent'|'hiddenContentPage'|'features') {
 const internals=JE.internals??={};
 if (name==='features') return internals.features??={};
 if (name==='hiddenContentPage') return internals.hiddenContentPage??={};
 const surface=internals.hiddenContent??={};
 // The proxy validates loader dependencies when used, while setters retain the legacy facade.
 return new Proxy(surface, {get(target,key) {
  if (typeof key!=='string') return Reflect.get(target,key);
  const value:unknown=Reflect.get(target,key);
  if (value===undefined) throw new Error(`Missing hidden-content loader dependency: ${key}`);
  return value;
 }});
}
/** hidden-content's own slots (frontend.md §2.3): its owner-only `JE.internals` slots (internals-owners.json). */
export type HiddenContentOwn = Pick<NonNullable<HiddenHost['internals']>, 'hiddenContent' | 'hiddenContentPage' | 'hiddenContentRuntime' | 'features'>;
/**
 * Other features' facades hidden-content reads: seerr's `jellyseerrAPI` and `jellyseerrMoreInfo`. seerr's
 * public-api.ts types the full facades; the structural types on `HiddenHost` (only the members read here) type them.
 */
export type HiddenContentPeers = Required<Pick<HiddenHost, 'jellyseerrAPI' | 'jellyseerrMoreInfo'>>;
export type HiddenContentContext = FeatureContext<HiddenContentOwn, HiddenContentPeers, HiddenHost>;
/** The context a hidden-content module gets (step C3): `core` is the bridge the module already holds. */
export function hiddenContentContext(JE:HiddenHost):HiddenContentContext {
 return featureContext<HiddenContentOwn, HiddenContentPeers, HiddenHost>('hidden-content', JE, {
  internalSlots: ['hiddenContent', 'hiddenContentPage', 'hiddenContentRuntime', 'features'],
  // Same expression as registry() and runtime() below.
  internalsObject: () => JE.internals??={},
 });
}
/** Seerr's facades, only while the integration is on: they are installed either way, and the server refuses Seerr's routes when it is off. */
export function seerrPeers(JE:HiddenHost, ctx:HiddenContentContext) {
 const on=()=>JE.pluginConfig?.JellyseerrEnabled===true;
 return {
  get api() { return on() ? ctx.peer('jellyseerrAPI') : undefined; },
  get moreInfo() { return on() ? ctx.peer('jellyseerrMoreInfo') : undefined; },
 };
}
/**
 * hidden-content's `JE.homeRemoval` facade (step C4), published by features-remove-home.ts next to the helpers
 * themselves: Media Tags' and arr Search's item-menu rows reuse the native action-sheet row builder, and arr Search also
 * the sheet's fitting and the notification that stands in for a toast. It forwards the `features` slot's members on
 * each access, as media-tags' `JE.internals?.features?.buildNativeActionSheetItem` read did.
 */
export type HomeRemovalFacade = { readonly [K in 'buildNativeActionSheetItem' | 'fitRemoveItemToMenu' | 'showNotification']?: HomeSurfaceApi[K] | undefined };
export function homeRemovalFacade(JE:HiddenHost):HomeRemovalFacade {
 return {
  get buildNativeActionSheetItem() { return JE.internals?.features?.buildNativeActionSheetItem; },
  get fitRemoveItemToMenu() { return JE.internals?.features?.fitRemoveItemToMenu; },
  get showNotification() { return JE.internals?.features?.showNotification; },
 };
}
interface Runtime { modules:Set<string>; arrived():void; view:number; policy:number; queues:Map<string,Promise<unknown>>; cleanups:Set<()=>void>; identityCleanups:Set<()=>void> }
function runtime(JE:HiddenHost):Runtime {
 const internals=JE.internals??={};
 if(internals.hiddenContentRuntime)return internals.hiddenContentRuntime;
 const state:Runtime={modules:new Set(),arrived(){counted=location.href;},view:0,policy:0,queues:new Map(),cleanups:new Set(),identityCleanups:new Set()};
 internals.hiddenContentRuntime=state;
 // Count each address once. Jellyfin's router answers a hash navigation before Chromium calls these listeners (it hides
 // the old view, counted below, and a JE page may show for the new address); the popstate and hashchange that follow are
 // that same navigation and must not invalidate what was drawn for it.
 let counted=location.href;
 const invalidate=()=>{counted=location.href;state.view++;for(const cleanup of [...state.cleanups])cleanup();};
 const navigated=()=>{if(location.href!==counted)invalidate();};
 window.addEventListener('hashchange',navigated);
 window.addEventListener('popstate',navigated);
 document.addEventListener('viewhide',invalidate);
 const invalidateIdentity=()=>{invalidate();for(const cleanup of [...state.identityCleanups])cleanup();};
 // Page exit is the document's own pagehide (its target is the document): jellyfin-web dispatches a bubbling `pagehide` on
 // each view it leaves, and a back/forward-cache hide (persisted) may be shown again.
 window.addEventListener('pagehide',event=>{if((event.target===window||event.target===document)&&!event.persisted)invalidateIdentity();});
 JE.session?.onUserChange('hidden-content-runtime',invalidateIdentity);
 return state;
}
export function installOnce(JE:HiddenHost,name:string):boolean {
 const modules=runtime(JE).modules;if(modules.has(name))return false;modules.add(name);return true;
}
/** Closes a window when its page is left. The page may have come without either event: a phone's Back that closes a window over this one is no way out of it. */
export function onDispose(JE:HiddenHost,cleanup:()=>void):()=>void {
 const {arrived,cleanups}=runtime(JE);arrived();cleanups.add(cleanup);return ()=>cleanups.delete(cleanup);
}
/** Dispose identity-owned UI on account change or page exit, while preserving SPA navigation. */
export function onIdentityDispose(JE:HiddenHost,cleanup:()=>void):()=>void {
 const cleanups=runtime(JE).identityCleanups;cleanups.add(cleanup);return ()=>cleanups.delete(cleanup);
}
/** A shared view generation rejects navigation away and back to the same route. */
export function lease(JE:HiddenHost,view=false) {
 JE.session?.checkNow?.('hidden-content-operation');
 const state=runtime(JE), version=state.view, api=getApi();
 const epoch=JE.session?.getEpoch(), userId=api.getCurrentUserId(), root=api.getUrl('/'), token=api.accessToken?.(), route=location.hash;
 return {api,destination:JSON.stringify([root,userId]),current:()=> {
  try {return !!browser.document && browser.ApiClient===api && (epoch===undefined || JE.session?.isCurrent(epoch)===true)
   && api.getCurrentUserId()===userId && api.getUrl('/')===root && api.accessToken?.()===token
   && (!view || (state.view===version && browser.location.hash===route));} catch {return false;}
 }};
}
/** Invalidate queued visibility decisions when the current policy changes. */
export function invalidatePolicy(JE:HiddenHost):void {runtime(JE).policy++;}
/** Bind a visibility batch to the policy and view that produced it. */
export function policyLease(JE:HiddenHost) {
 const token=lease(JE,true), state=runtime(JE), policy=state.policy;
 return {current:()=>token.current() && state.policy===policy};
}
/**
 * Reads and writes of one list run one at a time, and ApiClient.ajax only gives up on a request when asked to: one that
 * never gets an answer fails after this long, so what waits behind it goes on.
 */
const REQUEST_TIMEOUT_MS = 30000;
export async function withTimeout<T>(request: Promise<T>): Promise<T> {
 let timer: ReturnType<typeof setTimeout> | undefined;
 const timedOut = new Promise<never>((_, reject) => {
  timer = setTimeout(() => reject(new Error('hidden-content request timed out')), REQUEST_TIMEOUT_MS);
 });
 try { return await Promise.race([request, timedOut]); } finally { clearTimeout(timer); }
}
/** Order writes per destination document; unrelated accounts never wait for its transport. */
export function enqueueWrite<T>(JE:HiddenHost,operation:(api:Api)=>Promise<T>):Promise<T> {
 const token=lease(JE),queues=runtime(JE).queues;
 const previous=queues.get(token.destination)??Promise.resolve();
 const next=previous.catch(()=>undefined).then(()=>{if(!token.current())throw new Error('Stale hidden-content write');return operation(token.api);});
 queues.set(token.destination,next);
 const release=()=>{if(queues.get(token.destination)===next)queues.delete(token.destination);};
 void next.then(release,release);
 return next;
}
/** Wait only for this document, retaining its barrier if the user leaves and returns. */
export function pendingWrites(JE:HiddenHost):Promise<unknown>{
 const token=lease(JE);return runtime(JE).queues.get(token.destination)??Promise.resolve();
}
/**
 * Binds work of the manage page to the signed-in user and the page's address. Home's addresses count as one: its tab is
 * drawn in the frame of the click, before the address names it, and is kept while the user is elsewhere. Its address is
 * read last: a page that is closed has none any more.
 */
export function pageLease(JE:HiddenHost) {
 const token=lease(JE), place=()=>isHomeAddress(browser.location.hash)?'home':browser.location.hash, there=place();
 return {...token,current:()=>token.current() && place()===there};
}
export function selectionLease(JE:HiddenHost,checkEditing=true){
 const token=pageLease(JE),state=registry(JE,'hiddenContentPage').state;
 const version=state.adminLoadToken,uid=state.selectedAdminUserId,editing=state.adminEditMode;
 return {current:()=>token.current() && state.adminLoadToken===version && state.selectedAdminUserId===uid && (!checkEditing || state.adminEditMode===editing)};
}
