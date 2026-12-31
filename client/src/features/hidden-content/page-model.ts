import type { ListedItem, AdminUser } from './model';
export interface Group {seriesName:string;seriesId:string;items:ListedItem[]}
/** What the page decides about a show's card when it makes one. */
export interface GroupCardOptions {
 /** Whether the card starts with its entries listed. */
 open:boolean;
 /** The user opened or closed the card. */
 onToggle(open:boolean):void;
 /** Runs over the entries' rows once they are made: they are made when they are first listed. */
 finish(rows:HTMLElement):void;
}
export interface PageState {
 /** Whether the shows' cards list their entries, and the shows where the user chose otherwise. */
 groupsOpen:boolean;openGroups:Map<string,boolean>;
 pageVisible:boolean;previousPage:Element|null;searchQuery:string;scopedOnly:boolean;
 locationSignature:string|null;locationTimer:ReturnType<typeof setInterval>|null;
 _customTabContainer:HTMLElement|null;
 adminIsAdmin:boolean|null;adminUsers:AdminUser[]|null;
 /** The read of the users under way; one that finds another here, or none, is not wanted any more. */
 adminUsersLoading:object|null;
 /** The users as last known: offered until the list has been read again. */
 knownAdminUsers:AdminUser[]|null;
 selectedAdminUserId:string|null;adminEditMode:boolean;adminUserName:string;
 adminItems:ListedItem[]|null;adminItemsUserId:string|null;adminLoadError:boolean;adminLoadToken:number;
 /** When the Spoiler Guard changed last (Date.now()), if it did since the page was first opened. */
 guardChangedAt:number|null;
}
/** The users an administrator can choose from, as far as they are known. */
export const offeredUsers = ({adminUsers,knownAdminUsers}:PageState):AdminUser[] => adminUsers ?? knownAdminUsers ?? [];
export interface PageSurface {
 state:PageState;POSTER_MAX_WIDTH:number;
 scopeBadgeText(scope?:string):string;scopeUnhideText(scope?:string):string;
 showUnhideConfirmation(message:string,onConfirm:()=>void,itemName?:string):void;
 injectStyles():void;maybeInitAdminFilter():Promise<void>;onAdminUserChange(value:string|null):Promise<void>;
 toOpaqueColor(value:unknown):string|null;applyAdminThemeVars(container:HTMLElement):void;isCssColor(value:unknown):value is string;
 createAdminViewingBadge():HTMLElement;handleUnhide(key:string):void;handleUnhideMany(keys:string[]):void;openAdminAddModal():void;
 createGroupCard(group:Group,options:GroupCardOptions):HTMLElement;setGroupOpen(card:Element,open:boolean):void;createSection(title:string,content:HTMLElement,expandAll?:{open:boolean;toggle(open:boolean):void}):HTMLElement;
 renderPage(container?:HTMLElement):void;
 /** The list of users has been read: the page that is drawn offers them, and nothing else of it changes. */
 offerUsers():void;
 /** Whether this container still shows the user's own list as it is now: coming back to it needs no drawing. */
 showsNow(container:HTMLElement):boolean;
 /** Draw a container that holds the page anew, in another language. */
 sayAgain(container:HTMLElement|null):void;createPageContainer():HTMLElement;showPage():boolean;hidePage():void;
 handleNavigation():void;handleViewShow(event:Event):void;handleNavClick(event:MouseEvent):void;
 initializeEntry():void;renderForCustomTab(container?:HTMLElement):void;
}
export interface SearchResult {source:string;itemId:string;name:string;type:string;tmdbId:string;posterPath:string;year:string|number}
/**
 * The address of a picture of Jellyfin's, once the Spoiler Guard changed: under the old one the browser may still have the
 * picture from before. The mark is the guard's own (spoiler-guard/image-refresh.ts).
 */
export const asGuardedNow=(url:string,changedAt:number|null):string=>changedAt?`${url}${url.includes('?')?'&':'?'}_sbcb=${changedAt}`:url;
