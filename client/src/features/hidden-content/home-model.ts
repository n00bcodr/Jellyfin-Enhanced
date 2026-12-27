import { normalizeId } from './model';
export type HomeSurface='continuewatching'|'nextup';
export interface RemoveTarget {itemId:string;surface:HomeSurface;card:HTMLElement;name:string}
/** Several removed together share it. `failure`: the person knows that not all worked. `anew`: they were asked to start the damaged list anew; undefined when that could not be asked. */
export interface Told {failure:boolean;anew?:Promise<boolean|undefined>}
export interface SurfaceConfig {path:string;labelKey:string;nameKey:string;successKey:string}
export interface HomeSurfaceApi {
 showNotification(message:string,type?:string):void;
 REMOVE_SURFACES:Record<HomeSurface,SurfaceConfig>;
 buildNativeActionSheetItem(scroller:HTMLElement,options:{dataId:string;icon:string;text:string}):HTMLButtonElement;
 fitRemoveItemToMenu(button:HTMLElement,scroller:HTMLElement):void;
 /** Several removed together share `told`: when they fail, one sentence says so. */
 removeFromHomeSurface(itemId:string,surface:string,card?:HTMLElement|null,told?:Told):Promise<boolean>;
 getActiveActionSheetScroller():HTMLElement|null;
}
export function isHomeSurface(value:unknown):value is HomeSurface {return value==='continuewatching'||value==='nextup';}
/**
 * The removal of an item from a row, and its hiding by the button of its card there, as `answerFirst` knows them: until they
 * are through, the card filter goes by these.
 */
export const removalKey=(surface:string,itemId:string):string=>`home-row:${surface}:${normalizeId(itemId)}`;
export const hidingKey=(surface:string,itemId:string):string=>`home-hide:${surface}:${normalizeId(itemId)}`;
/** On a card that was removed here: the row it was removed from, for where the row itself is not recognised. */
export const REMOVED_FROM='data-je-removed-from';
export function errorMessage(error:unknown,fallback:string):string {
 if(!error||typeof error!=='object')return fallback;
 if('responseJSON' in error && error.responseJSON && typeof error.responseJSON==='object') {
  const r=error.responseJSON;
  if('message' in r && typeof r.message==='string')return r.message;
  if('Message' in r && typeof r.Message==='string')return r.Message;
 }
 return 'statusText' in error && typeof error.statusText==='string'?error.statusText:fallback;
}
