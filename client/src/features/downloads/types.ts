import type { LiveChange } from '../../core/live';
import type { Decisions } from './decisions';
import type { DownloadsContext, DownloadsHost, DownloadsWindow, DownloadsApi } from './host';
export type List = 'requests' | 'issues' | 'history';
/** A part of the page with an answer of its own. */
export type Section = 'downloads' | List;
export interface Item {
 id?: string | number | undefined;
 title?: string | undefined; subtitle?: string | undefined; source?: string | undefined; instanceName?: string | undefined; instanceId?: string | number | undefined;
 status?: string | undefined; mediaStatus?: string | undefined; requestStatus?: number | undefined; is4k?: boolean | undefined;
 posterUrl?: string | undefined; jellyfinMediaId?: string | undefined; timeRemaining?: string | undefined;
 type?: string | undefined; requestedBy?: string | undefined; requestedByAvatar?: string | undefined; createdAt?: string | undefined; date?: string | undefined;
 nextAirDate?: string | undefined; digitalReleaseDate?: string | undefined; theatricalReleaseDate?: string | undefined; eventType?: string | undefined;
 progress?: number | undefined; seasonNumber?: number | undefined; episodeNumber?: number | undefined; totalSize?: number | undefined; sizeRemaining?: number | undefined;
 year?: number | undefined; tmdbId?: number | undefined; tvdbId?: number | undefined; episodeCount?: number | undefined; importedCount?: number | undefined; isOrphaned?: boolean | undefined;
 /** Whether the server lists it under Coming Soon. It knows the dates also when Spoiler Guard hides them. */
 isComingSoon?: boolean | undefined;
 /** Whether this caller may remove the request (GET arr/requests): managers always, others only their own. */
 canRemove?: boolean | undefined;
 /** Nobody knows what became of a decision on this request: its buttons wait until the list was read again. */
 unsure?: boolean | undefined;
 /** A request whose title, poster and dates are still being asked for. */
 untitled?: boolean | undefined;
}
export interface Media {
 id?: number | undefined; tmdbId?: number | undefined; title?: string | undefined; name?: string | undefined; originalTitle?: string | undefined; originalName?: string | undefined;
 posterPath?: string | undefined; poster_path?: string | undefined; posterUrl?: string | undefined; backdropPath?: string | undefined; backdrop_path?: string | undefined; releaseDate?: string | undefined; release_date?: string | undefined;
 firstAirDate?: string | undefined; first_air_date?: string | undefined; mediaType?: string | undefined; jellyfinMediaId?: string | undefined; jellyfinMediaId4k?: string | undefined; jellyfinMediaId4K?: string | undefined;
 mediaInfo?: Media | undefined; mediaInfo4k?: Media | undefined; mediaInfo4K?: Media | undefined;
}
export interface Issue {
 id?: string | number | undefined; media?: Media | undefined; mediaType?: string | undefined; type?: string | undefined; tmdbId?: number | undefined;
 issueType?: number | undefined; problemType?: number | undefined; status?: string | number | undefined; createdAt?: string | undefined; message?: string | undefined;
 comments?: {message?: string | undefined}[] | undefined;
 /** Its title and poster are still being asked for. */
 untitled?: true;
 createdBy?: {jellyfinUsername?: string | undefined; displayName?: string | undefined; username?: string | undefined; email?: string | undefined; avatar?: string | undefined} | undefined;
}
export type Group = {type:'single'; item: Item} | SeasonGroup;
export interface SeasonGroup {type:'seasonPack';item:Item;episodes:Item[];episodeRange:string;episodeCount:number}
export interface State {
 /** Sections that have not been read yet for the filter and page chosen: they show placeholders, not "nothing found". */
 unread?:Set<Section>;
 /** How many cards a list showed before it became unread, so its placeholders take the same room. */
 placeholders?:Partial<Record<List,number>>;
 /** Rows are left out because a viewer's parental limit could not be checked. */
 downloadsUnchecked?:boolean;historyUnchecked?:boolean;
 downloadsError?:boolean;requestsError?:boolean;historyError?:boolean;
 /** Sections that could not be read again and show what they had. */
 notUpdated?:Set<Section>;
 /** When the server said what a section shows, where that is known. */
 /** The last list that could not be read was refused because the sign-in has ended. */
 signedOut?:boolean;
 /** The user has no Seerr account. */
 requestsNoAccount?:boolean;
 downloads: Item[]; requests: Item[]; issues: Issue[]; history: Item[];
 requestsPage:number; requestsTotalPages:number; requestsFilter:string; canApproveRequests:boolean; requestsOlder?:boolean | 'live';
 /** The mark of the Seerr database the requests are numbered by, where the server knew it: each card carries it. */
 requestsDatabase?:string | undefined;
 /** What was decided about requests and the list read last does not say yet. */
 decisions?:Decisions;
 /** The requests shown are only the beginning of the list: placeholders follow them. */
 requestsPartial?:boolean;
 issuesPage:number; issuesTotalPages:number; issuesError:boolean; issuesFilter:string;
 /** The user may not view issues: the page is drawn without them. */
 issuesPermissionDenied?:boolean;
 historyPage:number; historyTotalPages:number; historyVisible:boolean;
 requestsPageSize?:number; issuesPageSize?:number; historyPageSize?:number;
 isLoading:boolean; pollTimer:number|null; pageVisible:boolean; previousPage:Element|null; locationSignature:string|null; locationUnsubscribe:(()=>void)|null;
 downloadsActiveTab:string; downloadsSearchQuery:string; downloadsSearchVisible:boolean;
 _customTabContainer:HTMLElement|null; _customTabMode?:boolean; _pluginPageVisible?:boolean;
}
export interface LinkMatch {urlMappings?:string; instanceUrl?:string; titleSlug?:string}
export interface LinkEntry {matches:LinkMatch[]}
export interface Links {movies?:Record<string,LinkEntry>;series?:Record<string,LinkEntry>}
export interface Page {
 runtime?: import("./runtime").Runtime;
 state:State;
 renderPage(target?:HTMLElement):void; renderSection(section:Section):void; createPageContainer():HTMLElement; injectStyles(opened?: boolean):void; initializeEntry():void;
 clearAvatarObjectUrlCache(force?:boolean):void; hydrateAvatarImages(container:Element):void; hydrateExternalLinks(container:Element):Promise<void>;
 fetchRequests():Promise<unknown>;fetchIssues():Promise<unknown>;fetchHistory():Promise<unknown>;loadAllData():Promise<void>;saveView():void;
 /** The page is about to be shown or prepared: this account's filters, and no lists that are too old. */
 beginVisit():void;prepare():void;
 /** The settings or what the server answers changed. `shown`: the page is on screen. */
 takeOver(change:LiveChange,shown:boolean):void;
 /** The page is switched off: it holds nothing any more. */
 forget():void;
 /** The links to Sonarr and Radarr may be others now: those shown stay until they have been looked up again. */
 renewLinks():void;prepareChoice(list:List,page:number,filter?:string):void;prepareNext(...lists:List[]):void;showChosen(list:List,newFilter:boolean):void;show(lease:import("./runtime").Lease,section?:Section):void;retry():Promise<void>;
 handleRequestAction(button:HTMLButtonElement,action:'approve'|'decline'):void;
 /** The pointer or the focus is on Approve with options: gets its dialog ready. */
 prepareOptions():void;
 handleApproveWithOptions(button:HTMLButtonElement):Promise<void>;
 handleRemoveRequest(button:HTMLButtonElement):Promise<void>;
 getIssueMediaType(issue:Issue):string;getIssueTmdbId(issue:Issue):number|null;
 getStatusColors():Record<string,string>;translateStatus(status:string|null|undefined):string;statusColor(colors:Readonly<Record<string,string>>,status:string|null|undefined):string;statusKey(status:string|null|undefined):string;formatEpisodeRanges(numbers:readonly (number|undefined)[]):string;getDownloadStatuses():[string,number][];getFilteredDownloads():Item[];
 formatTimeRemaining(value:string|null|undefined):string;formatRelativeDate(value:string|undefined):string;
 getReleaseDateLabel(item:Item):{label:string|{text:string};icon:string}|null;
 formatDownloadStats(total:number|undefined,remaining:number|undefined):string; resolveRequestStatus(status:string|undefined,item?:Item|null):{label:string;className:string};groupDownloads(items:Item[]):Group[];
 renderDownloadCard(item:Item):string;renderRequestCard(item:Item):string;renderIssueCard(item:Issue):string;renderHistoryCard(item:Item):string;renderSeasonPackCard(group:SeasonGroup):string;buildDownloadsSection():string;
 filterDownloads(status:string):void;searchDownloads(query:string):void;filterRequests(filter:string):void;filterIssues(filter:string):void;
 nextPage():void;prevPage():void;nextIssuesPage():void;prevIssuesPage():void;nextHistoryPage():void;prevHistoryPage():void;
}
export interface PublicPage extends Pick<Page,'renderPage'|'injectStyles'|'beginVisit'|'filterDownloads'|'searchDownloads'|'filterRequests'|'filterIssues'|'nextPage'|'prevPage'|'nextIssuesPage'|'prevIssuesPage'|'nextHistoryPage'|'prevHistoryPage'> {
 initialize():void;prepare():void;showPage():void;hidePage():void;refresh():Promise<void>;startPolling():void;stopPolling():void;renderForCustomTab(target?:HTMLElement):void;_state:State;
}
export interface Dependencies {JE:DownloadsHost;P:Page;host:DownloadsWindow;ctx:DownloadsContext;getApi():DownloadsApi}
