import {object, string, optionalString, optionalNumber, array, optionalBoolean, number} from '../shared/wire';
import type {Item} from './types';
function readItem(value: unknown): Item {const v=object(value), tags = v.ImageTags == null ? {} : object(v.ImageTags), ids = v.ProviderIds == null ? {} : object(v.ProviderIds), user = v.UserData == null ? {} : object(v.UserData); return {
 Id: string(v.Id), Name: string(v.Name), Type: optionalString(v.Type), ProviderIds: {Tmdb: optionalString(ids.Tmdb)}, SeriesId: optionalString(v.SeriesId), SeriesPrimaryImageTag: optionalString(v.SeriesPrimaryImageTag), ImageTags: {Primary: optionalString(tags.Primary)},
 Genres: v.Genres == null ? undefined : array(v.Genres, string), Overview: optionalString(v.Overview), ChildCount: optionalNumber(v.ChildCount), RunTimeTicks: optionalNumber(v.RunTimeTicks), ProductionYear: optionalNumber(v.ProductionYear), CommunityRating: optionalNumber(v.CommunityRating), IndexNumber: optionalNumber(v.IndexNumber), UserData: {UnplayedItemCount: optionalNumber(user.UnplayedItemCount)}};}
export function readItems(value: unknown): Item[] {return array(object(value).Items, readItem);}
/** `version`: of another version of the film, which has a state of its own; `later`: its date, where Jellyfin says that one for the first version too. `SeasonId`: of an episode that is in a season. */
export interface PlayState {Id: string; SeasonId?: string | undefined; Played: boolean; PlayCount: number; PlaybackPositionTicks: number; LastPlayedDate?: string | undefined; version?: true; later?: string | undefined}
function readState(Id: string, value: unknown): PlayState {const u=object(value); return {Id, Played:optionalBoolean(u.Played)===true, PlayCount:number(u.PlayCount), PlaybackPositionTicks:number(u.PlaybackPositionTicks), LastPlayedDate:optionalString(u.LastPlayedDate)};}
/** Play state of each item, with `undefined` in the place of one whose state cannot be read: an item without user data is never "not played". */
export function readEachPlayState(value: unknown): (PlayState | undefined)[] {return array(object(value).Items, item => {try {const v=object(item); const season=optionalString(v.SeasonId); return {...readState(string(v.Id), v.UserData), SeasonId: season && /[^0-]/.test(season) ? season : undefined};} catch {return undefined;}});}
export function readVersionState(Id: string, value: unknown): PlayState {return {...readState(Id, value), version: true};}
/** How many versions a film has: Jellyfin says it only of one that has several. */
export function readVersionCount(value: unknown): number {return array(object(value).Items, item => optionalNumber(object(item).MediaSourceCount) ?? 1)[0] ?? 1;}
/** The versions of a film, each of which is an item. */
export function readVersions(value: unknown): string[] {return array(object(value).Items, item => array(object(item).MediaSources, source => string(object(source).Id))).flat();}
/** When the film was played last, from the answer to marking it. */
export function readMarkedDate(value: unknown): number {return Date.parse(optionalString(object(value).LastPlayedDate) ?? '');}
/** The server's own time, from its answer to /GetUtcTime. */
export function readServerTime(value: unknown): number {return Date.parse(optionalString(object(value).ResponseTransmissionTime) ?? '');}
/** What Rewind puts back on the watchlist: the item's rating before the swipe, `undefined` when it had none. */
export interface LikeState {likes: boolean | undefined}
export function readLike(value: unknown, id: string): LikeState {const item=array(object(value).Items, object).find(v => v.Id===id); return {likes: optionalBoolean(object(item?.UserData).Likes)};}
export function readAdmin(value: unknown): boolean {return optionalBoolean(object(object(value).Policy).IsAdministrator) === true;}
export function readEvents(value: unknown) {const v = object(value); return {users: array(v.users,string), events: array(v.events, value => {const e=object(value); const ts=string(e.ts); if (!Number.isFinite(Date.parse(ts))) throw Error('Invalid event timestamp'); return {ts, user:string(e.user), action:optionalString(e.action), type:string(e.type), undoOf:optionalString(e.undoOf), ok:optionalBoolean(e.ok), itemId:optionalString(e.itemId), itemName:optionalString(e.itemName), kind:optionalString(e.kind), seasons:e.seasons == null ? undefined : array(e.seasons,string)};})};}
export function readSummary(value: unknown) {const v=object(value); const top=(value:unknown)=>array(value,value=>{const t=object(value); return {itemId:string(t.itemId),name:optionalString(t.name),count:number(t.count),users:array(t.users,string)};}); return {users:array(v.users,value=>{const u=object(value); return {user:string(u.user),watched:number(u.watched),dismiss:number(u.dismiss),watchlist:number(u.watchlist),lastSeen:optionalString(u.lastSeen)};}), topWatched:top(v.topWatched),topDismissed:top(v.topDismissed),topWatchlisted:top(v.topWatchlisted)};}
