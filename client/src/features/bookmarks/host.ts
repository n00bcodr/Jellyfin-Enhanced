import type { FocusUi } from '../shared/modal-focus';
import type { ObserveTabContainers } from '../shared/tab-container';
import type { BookmarkDocumentResponse, BookmarkOperation, BookmarkSaveReceipt, JsonValue } from '../../contracts/generated';
import { decodeBookmarkDocument } from '../../core/bookmark-document';
import { featureContext, type FeatureContext } from '../../host/context';
import type { Live } from '../../core/live';
import type { PageLoader } from '../shared/standalone-page';
import type { BookmarkApi,BookmarkDocument,Item,Library,Owner } from './types';
interface Ajax { type: string; url: string; dataType?: string; contentType?: string; data?: string }
export interface BookmarkHost {
 pluginConfig?: { BookmarksEnabled?: boolean; BookmarksUsePluginPages?: boolean; BookmarksUseCustomTabs?: boolean; BookmarksUseNativeTab?: boolean };
 userConfig: Owner; bookmarks: BookmarkApi; internals: { bookmarksLibrary?: Partial<Library>; bookmarkLifetimes?: Record<string, {dispose(): void; cancelPending(): void}> };
 session?: { getEpoch(): number; isCurrent(epoch: number): boolean; onUserChange(name: string, callback: () => void): (() => void) | void };
 loader?: PageLoader; live?: Live;
 t(key: string, params?: Record<string, string | number>): string; toast(message: string, duration?: number, options?: { failed?: boolean }): void; escapeHtml(text: string | undefined): string;
 isVideoPage(): boolean; initializeBookmarks(): void; cleanupBookmarks(): void;
 nativeTabs: { register(id: string, title: string, mount: (panel: HTMLElement) => void, icon: string): void };
 helpers: {
 getItemCached?(id: string, options: {userId: string | null}): Promise<unknown>;
 disconnectObserver(id: string): void; createObserver(id: string, callback: () => void, node: Node, options: MutationObserverInit): void;
 onBodyMutation(id: string, callback: (records: MutationRecord[]) => void, options?: { priority?: number; outsideCards?: boolean }): { unsubscribe(): void };
 isActiveTabContainer(node: HTMLElement): boolean;
 onSidebarRebuilt(id: string, selector: string, callback: () => void): unknown;
 observeTabContainers: ObserveTabContainers<unknown>;
 };
 core: {
 api: { fetch(url: string): Promise<unknown> };
 lifecycle: { register(name: string): {addListener(target: EventTarget, event: string, callback: (event: Event) => void, capture?: boolean): void} };
 ui?: FocusUi;
 navigation: { onViewPage(callback: (view: unknown, element: unknown, hash: unknown, item: unknown, event: Event | null) => void): unknown; onNavigate(callback: () => void): unknown };
 };
}
interface Api {
 accessToken?(): string; getCurrentUserId(): string | null; getUrl(path: string, query?: Record<string, string>): string; ajax(options: Ajax): Promise<unknown>;
 getItem(userId: string | null, id: string): Promise<unknown>;
 getImageUrl(id: string, options: {type: string; maxWidth: number; tag?: string | undefined}): string;
 _deviceId?: string; deviceId(): string; serverId?(): string | undefined;
}
export interface HostWindow extends Window {
 JellyfinEnhanced?: BookmarkHost; JE?: BookmarkHost; ApiClient?: Api;
 ConnectionManager?: {currentApiClient(): Api | undefined};
 Emby?: {Page?: {show(path: string): void}};
}
/** bookmarks' own slots (frontend.md §2.3): the facades it publishes on JE and its JE.internals slots. */
export type BookmarksOwn = Pick<BookmarkHost, 'bookmarks' | 'initializeBookmarks' | 'cleanupBookmarks'> & BookmarkHost['internals'];
/** bookmarks reads no other feature's facade. */
export type BookmarksPeers = Record<never, never>;
export type BookmarksContext = FeatureContext<BookmarksOwn, BookmarksPeers, BookmarkHost>;
export function bookmarksHost() {
 const host: HostWindow = window;
 const JE = host.JellyfinEnhanced;
 if (!JE) throw new Error('Bookmarks loaded before Jellyfin Enhanced');
 const ctx: BookmarksContext = featureContext<BookmarksOwn, BookmarksPeers, BookmarkHost>('bookmarks', JE, {
  facades: ['bookmarks', 'initializeBookmarks', 'cleanupBookmarks'],
  internalSlots: ['bookmarksLibrary', 'bookmarkLifetimes'],
  internalsObject: () => JE.internals ??= {},
 });
 const getApi = () => { const api = host.ApiClient || host.ConnectionManager?.currentApiClient(); if (!api) throw new Error('API client not available'); return api; };
 return { ctx, host, getApi };
}
/** The bridge the library boot waits for (library-init.ts): this window's, else a same-origin parent frame's. */
export function findBridge(host: HostWindow): BookmarkHost | null {
    // Try common globals first
    if (host.JE) return host.JE;
    if (host.JellyfinEnhanced) return host.JellyfinEnhanced;

    // Optional same-origin frame bridge; cross-origin frames are not readable.
    for (const frame of [window.parent, window.top]) {
      try {
        const parent: (Window & {JE?: BookmarkHost; JellyfinEnhanced?: BookmarkHost}) | null = frame;
        const candidate = parent?.JE || parent?.JellyfinEnhanced;
        if (candidate) return candidate;
      } catch { /* Cross-origin frame: use local host only. */ }
    }

    return null;
}
function record(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
export function readItem(value: unknown): Item {
 if (!record(value) || typeof value.Id !== 'string') throw new Error('Invalid item response');
 const text = (key: string) => typeof value[key] === 'string' ? value[key] : undefined;
 const number = (key: string) => typeof value[key] === 'number' && Number.isFinite(value[key]) ? value[key] : undefined;
 const providers = record(value.ProviderIds) ? value.ProviderIds : {};
 const tags = record(value.ImageTags) ? value.ImageTags : {};
 const user = record(value.UserData) ? value.UserData : {};
 return { Id: value.Id, Name: text('Name'), Type: text('Type'), LocationType: text('LocationType'), SeriesId: text('SeriesId'), SeriesName: text('SeriesName'), ProductionYear: number('ProductionYear'),
 ParentIndexNumber: number('ParentIndexNumber'), IndexNumber: number('IndexNumber'),
 ProviderIds: { Tmdb: typeof providers.Tmdb === 'string' ? providers.Tmdb : undefined, Tvdb: typeof providers.Tvdb === 'string' ? providers.Tvdb : undefined },
 ImageTags: {Primary: typeof tags.Primary === 'string' ? tags.Primary : undefined}, UserData: {Key: typeof user.Key === 'string' ? user.Key : undefined} };
}
export function readItems(value: unknown): Item[] {
 if (typeof value === 'string') return readItems(JSON.parse(value));
 if (!record(value) || !Array.isArray(value.Items)) throw new Error('Invalid items response');
 return value.Items.map(readItem);
}
export function readSessions(value: unknown): {Id: string; DeviceId: string}[] {
 if (!Array.isArray(value)) throw new Error('Invalid sessions response');
 return value.flatMap((entry: unknown) => record(entry) && typeof entry.Id === 'string' && typeof entry.DeviceId === 'string' ? [{Id: entry.Id, DeviceId: entry.DeviceId}] : []);
}
export function lease(JE: BookmarkHost): () => boolean {
 const owner = JE.userConfig, epoch = JE.session?.getEpoch();
 return () => JE.userConfig === owner && (epoch === undefined || JE.session?.isCurrent(epoch) === true);
}
export type BookmarkApiClient = Api;


/** Build explicit edits; extension values from old records are never copied through this port. */
function jsonValue(value: unknown): JsonValue {
 if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
 if (typeof value === 'number' && Number.isFinite(value)) return value;
 if (Array.isArray(value)) return value.map(jsonValue);
 if (record(value)) return Object.fromEntries(Object.entries(value).filter(([,v]) => v !== undefined).map(([k,v]) => [k, jsonValue(v)]));
 throw new Error('Invalid bookmark edit value');
}
export function bookmarkOperation(Kind: string, Id?: string, fields?: Record<string, unknown>, ExpectedItemId?: string): BookmarkOperation {
 return {Kind, Id: Id ?? null, SourceId: null, ExpectedItemId: ExpectedItemId ?? null, Offset: null, Fields: fields ? jsonValue(fields) : null};
}
/** Exactly these fields, all of them text. By hand: the generated schema is larger than everything else here, and this is all it says. */
function isTexts(value: unknown, ...fields: string[]): boolean {
 return record(value) && Object.keys(value).length === fields.length && fields.every(field => typeof value[field] === 'string');
}
const isReceipt = (value: unknown): value is BookmarkSaveReceipt => isTexts(value, 'Revision');
const isDocument = (value: unknown): value is BookmarkDocumentResponse => isTexts(value, 'Document', 'Revision');
/** What a save that failed can say: `problem` is a text of its own for it, `sameUser` whether whoever made the change is still here. */
export interface SaveProblem { problem?: string; sameUser: boolean }
/** As long as JE's own requests wait for Jellyfin (core/api/api.ts). */
const ANSWER_MS = 15_000;
/** ApiClient.ajax waits for ever: a request that never gets an answer fails after a while, so what waits behind it goes on. */
export async function inTime<T>(request: Promise<T>): Promise<T> {
 let timer: ReturnType<typeof setTimeout> | undefined;
 const late = new Promise<never>((_, reject) => { timer = setTimeout(() => { reject(Object.assign(new Error('No answer from Jellyfin'), { name: 'TimeoutError' })); }, ANSWER_MS); });
 try { return await Promise.race([request, late]); } finally { clearTimeout(timer); }
}
/** One change on its way: the document it is made on may be another one by the time it is sent. */
export interface Save {
 /** What it does to the records there are now; nothing when there is nothing to do (any more). */
 operations(): BookmarkOperation[];
 /** The document as it is stored now had to be read: `owner` has its revision, this puts the rest in place. */
 stored(document: BookmarkDocument): void;
 /** The same after a save that got no answer. Whether the change is in it: the server had it all the same. */
 arrived(document: BookmarkDocument): boolean;
 /** Told why, before the promise rejects. */
 explain(why: SaveProblem): void;
}
/** Saves one change, on what is stored now when another tab or device saved since. */
export function persistBookmarks(JE: BookmarkHost, getApi: () => BookmarkApiClient, owner: Owner, change: Save): Promise<void> {
 const save = persist(JE, getApi, owner, change);
 return JE.live?.wrote(save) ?? save;
}
async function persist(JE: BookmarkHost, getApi: () => BookmarkApiClient, owner: Owner, change: Save): Promise<void> {
 const api = getApi(), userId = api.getCurrentUserId(), token = api.accessToken?.(), baseUrl = api.getUrl('/'), current = lease(JE);
 const same = () => current() && getApi() === api && api.getCurrentUserId() === userId && api.accessToken?.() === token && api.getUrl('/') === baseUrl;
 // Without a revision the document did not come with the start-up answers: it is read now, before anything is sent.
 let problem = owner.bookmarkRevision ? undefined : 'bookmark_not_loaded_retry';
 try {
  if (!current() || JE.userConfig !== owner || !userId) throw new Error('Bookmark owner changed before saving');
  const binding = owner.bookmarkBinding;
  if (binding && (binding.client !== api || binding.userId !== userId || binding.token !== token || binding.baseUrl !== baseUrl)) throw new Error('Bookmark identity changed before saving');
  const url = api.getUrl(`/JellyfinEnhanced/user-settings/${userId}/bookmark-document`);
  // Finish the captured owner's queue even after navigation, never bind to a new owner.
  const has = (revision: string): void => {
   owner.bookmarkRevision = revision;
   owner.bookmarkBinding ??= { client: api, userId, token, baseUrl };
  };
  const save = async (Revision: string): Promise<void> => {
   const Operations = change.operations();
   if (!Operations.length) return;
   let response: unknown;
   try { response = await inTime(api.ajax({type: 'POST', url, contentType: 'application/json', dataType: 'json', data: JSON.stringify({Revision, Operations})})); }
   catch (error) {
    if (!record(error) || error.name !== 'TimeoutError') throw error;
    // Nobody knows whether it is stored. What is stored now says so.
    if (change.arrived(await readStored())) return;
    throw error;
   }
   if (!isReceipt(response) || !response.Revision) throw new Error('Invalid bookmark save receipt');
   has(response.Revision);
  };
  const readStored = async (): Promise<BookmarkDocument> => {
   const {document, revision} = await storedBookmarks(api, userId);
   // Reading can outlive the session that made the change.
   if (!same()) throw new Error('Bookmark owner changed before saving');
   has(revision);
   return document;
  };
  /** Read the document as it is stored now and send this change on top of it. */
  const saveOnStored = async (): Promise<void> => {
   change.stored(await readStored());
   await save(owner.bookmarkRevision ?? '');
  };
  try { await (owner.bookmarkRevision ? save(owner.bookmarkRevision) : saveOnStored()); }
  catch (error) {
   // Another tab or device saved since this page read the document: read it again and send this change once more.
   const conflicted = record(error) && (error.status === 409 || error.statusCode === 409);
   if (conflicted) problem = 'bookmark_changed_elsewhere';
   if (!conflicted || !same()) throw error;
   await saveOnStored();
  }
 } catch (error) {
  if (record(error) && error.status === 413) problem = 'save_too_large';
  change.explain({ ...(problem ? { problem } : {}), sameUser: same() });
  throw error;
 }
}
/** The user's bookmarks as the server has them now. */
async function storedBookmarks(api: Api, userId: string): Promise<{document: BookmarkDocument; revision: string}> {
 const stored: unknown = await inTime(api.ajax({type: 'GET', url: api.getUrl(`/JellyfinEnhanced/user-settings/${userId}/bookmark-document?_=${Date.now()}`), dataType: 'json'}));
 if (!isDocument(stored)) throw new Error('Invalid bookmark document');
 return { document: decodeBookmarkDocument(stored.Document) as BookmarkDocument, revision: stored.Revision };
}
/** Bookmarks that did not come with the start-up answers: asks for them now. Says whether they are there. */
export async function loadBookmarks(JE: BookmarkHost, getApi: () => BookmarkApiClient): Promise<boolean> {
 const api = getApi(), userId = api.getCurrentUserId(), token = api.accessToken?.(), baseUrl = api.getUrl('/'), owner = JE.userConfig, current = lease(JE);
 if (!userId) return false;
 try {
  const {document, revision} = await storedBookmarks(api, userId);
  // A bookmark saved meanwhile has read them itself.
  if (current() && !owner.bookmarkRevision) Object.assign(owner, { bookmark: document, bookmarkRevision: revision, bookmarkBinding: { client: api, userId, token, baseUrl } });
 } catch (error) {
  console.warn('🪼 Jellyfin Enhanced: The bookmarks could not be loaded:', error);
 }
 return current() && !!owner.bookmarkRevision;
}
