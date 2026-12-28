/** Stored documents deliberately retain unknown fields until backend migration. */
export interface HiddenItem extends Record<string, unknown> {
 itemId?: string; name?: string; type?: string; tmdbId?: string | number;
 posterPath?: string; seriesId?: string; seriesName?: string; hiddenAt?: string;
 seasonNumber?: number | null; episodeNumber?: number | null; hideScope?: string;
}
export interface HiddenDocument extends Record<string, unknown> { items: Record<string, HiddenItem>; settings: Record<string, unknown> }
export type ListedItem = HiddenItem & { _key: string };
/** `unreadable`: the server could not read this user's list, so `count` says nothing. */
export interface AdminUser { userId: string; userName: string; count: number; unreadable: boolean }
const defaults = {
 enabled:true, filterLibrary:true, filterDiscovery:true, filterUpcoming:true, filterCalendar:true,
 filterSearch:false, filterRecommendations:true, filterRequests:true, filterNextUp:true,
 filterContinueWatching:true, showHideConfirmation:true, showHideButtons:true, showButtonJellyseerr:true,
 showButtonLibrary:false, showButtonDetails:true, showButtonCast:false, experimentalHideCollections:false
};
export type Settings = typeof defaults;
export function record(value: unknown): Record<string, unknown> {
 if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid hidden-content object');
 return value as Record<string, unknown>;
}
export function normalizeId(id: unknown): string {
 if (typeof id === 'number' || typeof id === 'bigint') return String(id).replace(/-/g,'');
 // Most have no dash. A list of thousands is gone through as a page starts, and each card of a page is looked up.
 return typeof id === 'string' ? (id.includes('-') ? id.replace(/-/g,'') : id).toLowerCase() : '';
}
/** TMDB numbers films and shows separately, so a number means a title only together with its kind. */
export type TmdbKind = 'movie' | 'tv';
/**
 * The kinds of title a stored type, or a result's media type, stands for: both when it does not say. None for an
 * episode, a season or a person, which have numbers of their own. A Seerr collection is stored as a film.
 */
export function tmdbKinds(type: unknown): readonly TmdbKind[] {
 switch (typeof type === 'string' ? type.toLowerCase() : '') {
  case 'movie': case 'collection': return ['movie'];
  case 'series': case 'tv': return ['tv'];
  case 'episode': case 'season': case 'person': return [];
  default: return ['movie','tv'];
 }
}
/** The kind of a hidden title in the user's language; Jellyfin's own name for one that has no text. */
export function kindText(t: (key: string) => string, type: string | undefined): string {
 switch (type?.toLowerCase()) {
  case 'movie': return t('jellyseerr_card_badge_movie');
  case 'series': case 'tv': return t('jellyseerr_card_badge_series');
  case 'season': return t('requests_season');
  case 'episode': return t('calendar_episode');
  case 'person': return t('hidden_content_group_cast');
  case 'collection': case 'boxset': return t('jellyseerr_card_badge_collection');
  default: return type || '';
 }
}
/**
 * Where a title known by its TMDB number alone is stored: `tmdb-<id>`, or `tmdb-<kind>-<id>` when that key already holds
 * a title of the other kind. HiddenContentTitles.Key is the server's copy of this rule.
 */
export function tmdbKey(items: Record<string, HiddenItem>, tmdbId: string | number, type: unknown): string {
 const plain=`tmdb-${tmdbId}`, kinds=tmdbKinds(type), held=items[plain];
 if (kinds.length!==1) return plain;
 const typed=`tmdb-${kinds[0]}-${tmdbId}`;
 return items[typed] || held && !tmdbKinds(held.type).some(kind=>kinds.includes(kind)) ? typed : plain;
}
/** Hidden everywhere, not in a home row only. */
/**
 * Whether the server names it, or gives it a poster, as the reader's Spoiler Guard allows: an episode, a season, a part of a film
 * or an episode, and a film whose poster comes with the list. (A film of the library has its picture from Jellyfin.)
 */
export const isNamedByGuard = ({ type, itemId, posterPath }: HiddenItem): boolean =>
 /^(?:episode|season|video)$/i.test(type ?? '') || tmdbKinds(type).includes('movie') && (!!posterPath || !itemId);
export const isGlobalHide = (item: HiddenItem): boolean => (item.hideScope || 'global').toLowerCase()==='global';
export function isSameItem(item: { itemId?: string }, itemId: unknown): boolean {
 const wanted=normalizeId(itemId);
 return wanted!=='' && normalizeId(item.itemId)===wanted;
}
export function isSameTmdbTitle(item: { type?: string; tmdbId?: string | number }, tmdbId: unknown, type: unknown): boolean {
 const kinds=tmdbKinds(type);
 return !!tmdbId && String(item.tmdbId ?? '')===String(tmdbId) && tmdbKinds(item.type).some(kind=>kinds.includes(kind));
}
const itemStrings = ['itemId','name','type','posterPath','seriesId','seriesName','hiddenAt','hideScope'] as const;
// Seerr cards used to store titles HTML-escaped; such names read back as the title they escaped.
const ESCAPED: Readonly<Record<string, string>> = {'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#039;':"'",'&#39;':"'"};
const unescapeName = (name: string) => name.replace(/&(?:amp|lt|gt|quot|#0?39);/g, e => ESCAPED[e] ?? e);
/**
 * The list with names stored HTML-escaped read as plain text, for showing and matching (only the escaper's own
 * entities, only in names). Nothing is written back: a save starts from the list as stored, so an entry's stored text
 * changes only when the user changes that entry. Returns `doc` itself when no name needs it.
 */
export function withPlainNames(doc: HiddenDocument): HiddenDocument {
 let items: Record<string, HiddenItem> | null = null;
 for (const [key, item] of Object.entries(doc.items)) {
  if (typeof item.name !== 'string' || !item.name.includes('&')) continue;
  const name = unescapeName(item.name);
  if (name === item.name) continue;
  (items ??= { ...doc.items })[key] = { ...item, name };
 }
 return items ? { ...doc, items } : doc;
}
const owns = (source: object, key: string): boolean => Object.prototype.hasOwnProperty.call(source,key);
function field(source: Record<string, unknown>, name: string): unknown {
 return owns(source,name) ? source[name] : source[name[0]?.toUpperCase() + name.slice(1)];
}
/** The spellings of the fields read here: each one's in the server's files, by that and by the one used here. */
const STORED_AS = {
 itemId:'ItemId', name:'Name', type:'Type', posterPath:'PosterPath', seriesId:'SeriesId', seriesName:'SeriesName', hiddenAt:'HiddenAt',
 hideScope:'HideScope', tmdbId:'TmdbId', seasonNumber:'SeasonNumber', episodeNumber:'EpisodeNumber',
 ItemId:'ItemId', Name:'Name', Type:'Type', PosterPath:'PosterPath', SeriesId:'SeriesId', SeriesName:'SeriesName', HiddenAt:'HiddenAt',
 HideScope:'HideScope', TmdbId:'TmdbId', SeasonNumber:'SeasonNumber', EpisodeNumber:'EpisodeNumber'
} as const;
/**
 * One stored entry. Fields unknown here are kept as they are, before the known ones. A list can hold thousands, and it
 * is read again at every save: an entry is put together once, field by field, never by taking fields away from a copy
 * (which leaves an object that is slow to compare and to write ever after).
 */
export function decodeItem(value: unknown): HiddenItem {
 const raw = record(value);
 const read = (key: keyof typeof STORED_AS): unknown => (raw[key] !== undefined || owns(raw,key) ? raw[key] : raw[STORED_AS[key]]);
 const item: HiddenItem = Object.keys(raw).every(key=>owns(STORED_AS,key)) ? {} : Object.fromEntries(Object.entries(raw).filter(([key])=>!owns(STORED_AS,key)));
 for (const key of itemStrings) {
  const v = read(key);
  if (v !== undefined && v !== null) { if (typeof v !== 'string') throw new Error(`Invalid ${key}`); item[key]=v; }
 }
 const tmdb = read('tmdbId');
 if (tmdb !== undefined && tmdb !== null) {
  if (typeof tmdb !== 'string' && (typeof tmdb !== 'number' || !Number.isFinite(tmdb))) throw new Error('Invalid tmdbId');
  item.tmdbId=tmdb;
 }
 for (const key of ['seasonNumber','episodeNumber'] as const) {
  const v=read(key);
  if (v !== undefined) { if (v !== null && (typeof v !== 'number' || !Number.isFinite(v))) throw new Error(`Invalid ${key}`); item[key]=v; }
 }
 return item;
}
export function decodeDocument(value: unknown): HiddenDocument {
 const raw=record(value);
 const rawItems=record(field(raw,'items'));
 const rawSettings=field(raw,'settings');
 const settings=rawSettings == null ? {} : { ...record(rawSettings) };
 for (const key of Object.keys(defaults) as (keyof Settings)[]) {
  const v=field(settings,key);
  if (v !== undefined && typeof v !== 'boolean') throw new Error(`Invalid setting ${key}`);
  if (v !== undefined) settings[key]=v;
  delete settings[key[0]?.toUpperCase()+key.slice(1)];
 }
 const items: Record<string,HiddenItem>=Object.fromEntries(Object.entries(rawItems).map(([key,item])=>[key,decodeItem(item)]));
 const document: HiddenDocument={...raw,items,settings};
 delete document.Items; delete document.Settings;
 return document;
}
export function settingsFor(data: HiddenDocument): Settings {
 const settings={...defaults};
 for (const key of Object.keys(defaults) as (keyof Settings)[]) { const v=data.settings[key]; if (typeof v==='boolean') settings[key]=v; }
 return settings;
}
export function decodeUsers(value: unknown): AdminUser[] {
 const users=record(value).users;
 if (!Array.isArray(users)) throw new Error('Invalid admin user list');
 return users.map(value=>{
  const u=record(value);
  if (typeof u.userId!=='string'||typeof u.userName!=='string'||typeof u.count!=='number'||!Number.isInteger(u.count)||u.count<0) throw new Error('Invalid admin user');
  return {userId:u.userId,userName:u.userName,count:u.count,unreadable:u.unreadable===true};
 });
}
export function widestScope(a: string | undefined, b: string | undefined): string {
 if (!a) return b || ''; if (!b) return a;
 const left=a.toLowerCase(), right=b.toLowerCase();
 const ranks: Record<string,number>={global:4,homesections:3,continuewatching:2,nextup:2};
 const ra=ranks[left]??1, rb=ranks[right]??1;
 return ra===2 && rb===2 && left!==right ? 'homesections' : ra>=rb ? left : right;
}
export function mergeHomeScope(existing: string, incoming='continuewatching'): string {
 const ex=existing.toLowerCase(), inc=incoming.toLowerCase();
 return !ex ? inc : ex==='global'||ex==='homesections'||ex===inc ? ex : 'homesections';
}
export interface LibraryItem {
 Id?:string; Name?:string; Type?:string; SeriesId?:string; SeriesName?:string;
 ParentIndexNumber?:number; IndexNumber?:number; ProductionYear?:number;
 ProviderIds?:{Tmdb?:string;tmdb?:string};
}
export function decodeLibraryItem(value:unknown):LibraryItem {
 const r=record(value); const result:LibraryItem={};
 for(const k of ['Id','Name','Type','SeriesId','SeriesName'] as const){ const v=r[k];if(v!=null){if(typeof v!=='string')throw new Error(`Invalid item ${k}`);result[k]=v;} }
 for(const k of ['ParentIndexNumber','IndexNumber','ProductionYear'] as const){ const v=r[k];if(v!=null){if(typeof v!=='number'||!Number.isFinite(v))throw new Error(`Invalid item ${k}`);result[k]=v;} }
 if(r.ProviderIds!=null){const ids=record(r.ProviderIds);result.ProviderIds={}; for(const k of ['Tmdb','tmdb'] as const){const v=ids[k];if(v!=null){if(typeof v!=='string')throw new Error('Invalid provider ID');result.ProviderIds[k]=v;}}}
 return result;
}
export interface SeerrItem {id?:number;mediaType?:string;posterPath?:string;poster_path?:string;title?:string;name?:string;releaseDate?:string;firstAirDate?:string;jellyfinMediaId?:string}
export function decodeSeerrItem(value:unknown):SeerrItem {
 const r=record(value), result:SeerrItem={};
 for(const k of ['mediaType','posterPath','poster_path','title','name','releaseDate','firstAirDate'] as const){const v=r[k];if(v!=null){if(typeof v!=='string')throw new Error(`Invalid Seerr ${k}`);result[k]=v;}}
 if(r.id!=null){if(typeof r.id!=='number'||!Number.isFinite(r.id))throw new Error('Invalid Seerr ID');result.id=r.id;}
 // The Jellyfin item Seerr links the title to: set only for a title the library has.
 const info=r.mediaInfo&&typeof r.mediaInfo==='object'&&!Array.isArray(r.mediaInfo)?record(r.mediaInfo):{};
 const linked=[info.jellyfinMediaId,info.jellyfinMediaId4k].find((id):id is string=>typeof id==='string'&&id!=='');
 if(linked)result.jellyfinMediaId=linked;
 return result;
}
export function decodeSeerrSearch(value:unknown):{results:SeerrItem[]} {
 const results=record(value).results;if(!Array.isArray(results))throw new Error('Invalid Seerr results');return {results:results.map(decodeSeerrItem)};
}

/** Compare decoded records without depending on object identity or JSON key order. */
export function sameValue(left:unknown,right:unknown):boolean {
 if(Object.is(left,right))return true;
 if(left===null || right===null || typeof left!=='object' || typeof right!=='object')return false;
 if(Array.isArray(left)||Array.isArray(right))return Array.isArray(left)&&Array.isArray(right)&&left.length===right.length&&left.every((v,i)=>sameValue(v,right[i]));
 const a=record(left),b=record(right),keys=Object.keys(a);
 return keys.length===Object.keys(b).length&&keys.every(k=>owns(b,k)&&sameValue(a[k],b[k]));
}
/**
 * `onto` with each top-level field, item and setting that differs between `base` and `edited` taken from `edited`.
 * An item `base` holds that is changed or removed is also replaced or removed under a spelling of its key (compared
 * as IDs are, see normalizeId) that `base` does not hold: that is the server's copy of the same entry (it keys a
 * Continue Watching hide by the dashed ID, this client by the ID it was given). A key `base` holds and the changes
 * leave alone stays, as do entries under other spellings of an added key. `onto` itself when nothing was edited.
 */
export function withChanges(base:HiddenDocument,edited:HiddenDocument,onto:HiddenDocument):HiddenDocument {
 if(base===edited)return onto;
 const apply=<T>(from:Record<string,T>,to:Record<string,T>,target:Record<string,T>,respell=false):Record<string,T> => {
  const out={...target};
  const changed=[...new Set([...Object.keys(from),...Object.keys(to)])].filter(key=>!sameValue(from[key],to[key]));
  if(respell) {
   const replaced=new Set(changed.filter(key=>from[key]!==undefined).map(normalizeId)), keys=new Set(changed);
   for(const key of Object.keys(out))if(replaced.has(normalizeId(key))&&from[key]===undefined&&!keys.has(key))delete out[key];
  }
  for(const key of changed) {
   const value=to[key];
   if(value===undefined)delete out[key];else out[key]=value;
  }
  return out;
 };
 return {...apply(base,edited,onto),items:apply(base.items,edited.items,onto.items,true),settings:apply(base.settings,edited.settings,onto.settings)};
}
/** Whether everything `before` hides is still hidden in `after`, as widely or everywhere, under the same settings. */
export function onlyHidesMore(before:HiddenDocument,after:HiddenDocument):boolean {
 return sameValue(before.settings,after.settings)&&Object.entries(before.items).every(([key,item])=>{
  const now=after.items[key];
  return now===item||!!now&&(isGlobalHide(now)||now.hideScope===item.hideScope)&&['itemId','tmdbId','type'].every(name=>now[name]===item[name]);
 });
}
/** Ask the same parser which decimal fraction supplies the clock, ignoring comments/date fields. */
function parsedFraction(stamp:string,time:number):string {
 const seconds=Math.floor(time/1000)*1000,millis=time-seconds;
 const probe=millis===123?456:123;
 const decimals=/\.(\d+)/g;
 for(let match=decimals.exec(stamp);match;match=decimals.exec(stamp)) {
  const digits=match[1];if(!digits)continue;
  const start=match.index+1,end=start+digits.length;
  const replace=(value:string)=>stamp.slice(0,start)+value+digits.slice(3)+stamp.slice(end);
  const changed=Date.parse(replace(String(probe).padStart(3,'0')));
  if(changed===seconds+probe)return digits;
  // At Date's maximum instant, any positive millisecond is outside TimeClip.
  // The zero probe must still identify this exact second; ignored comments do not become invalid.
  if(seconds+probe>8640000000000000&&!Number.isFinite(changed)&&Date.parse(replace('000'))===seconds)return digits;
 }
 return String(millis).padStart(3,'0');
}
/** Compare instants at their stored precision without duplicating Date.parse's legacy grammar. */
function compareHiddenTimes(left:string,right:string):number {
 const a=Date.parse(left),b=Date.parse(right);
 if(!Number.isFinite(a)||!Number.isFinite(b))return 0;
 const seconds=Math.floor(a/1000)-Math.floor(b/1000);
 if(seconds!==0)return seconds;
 const x=parsedFraction(left,a),y=parsedFraction(right,b),width=Math.max(x.length,y.length);
 const ax=x.padEnd(width,'0'),by=y.padEnd(width,'0');
 return ax<by?-1:ax>by?1:0;
}
/** Retain the original spelling of the earliest known hide time across aliases; `now` when none has one. */
export function earliestHiddenAt(items:HiddenItem[],now=new Date().toISOString()):string {
 let selected='';
 for(const item of items) {
  const stamp=item.hiddenAt;if(!stamp)continue;
  if(!selected || compareHiddenTimes(stamp,selected)<0)selected=stamp;
 }
 return selected||now;
}
/** Prefer the primary record's populated metadata, then fall back through its aliases. */
export function aliasMetadata(items:HiddenItem[]):HiddenItem {
 const merged:HiddenItem=Object.assign({},...items.slice().reverse());
 for(const key of ['name','type','posterPath','seriesId','seriesName'] as const) {
  const value=items.find(item=>!!item[key])?.[key];
  if(value!==undefined)merged[key]=value;
 }
 const tmdb=items.find(item=>item.tmdbId!==undefined&&item.tmdbId!=='')?.tmdbId;
 if(tmdb!==undefined)merged.tmdbId=tmdb;
 for(const key of ['seasonNumber','episodeNumber'] as const) {
  const value=items.find(item=>item[key]!=null)?.[key];
  if(value!==undefined)merged[key]=value;
 }
 return merged;
}
/** Sorts a list by when each entry was hidden, latest first. The dates are read once, not at every comparison. */
export function newestFirst<T extends HiddenItem>(items: T[]): T[] {
 const at = new Map(items.map(item => [item, item.hiddenAt ? new Date(item.hiddenAt).getTime() : 0]));
 return items.sort((a, b) => (at.get(b) ?? 0) - (at.get(a) ?? 0));
}
