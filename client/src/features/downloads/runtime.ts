import type { Dependencies } from './types';
import { activeContainer } from './active-container';
import { isHomeAddress } from '../shared/tab-container';
export interface Lease { current():boolean; }
/** Work of the page. `here`: the same person still has it open, also when a setting saved meanwhile has it read everything anew. */
export interface WorkLease extends Lease { here():boolean; }
export interface Runtime {
 installed:Set<string>; cleanup(callback:()=>void):void; capture(lane?:string):WorkLease; captureIdentity():Lease; invalidate():void; dispose():void;
 listen(target:EventTarget,event:string,callback:EventListener,capture?:boolean):void;
}
/** One owner stored on the feature facade, even when this module is bundled eight times. */
export function runtime(deps:Dependencies):Runtime {
 if(deps.P.runtime)return deps.P.runtime;
 const {JE,P,host}=deps;
 let generation=0,disposed=false;
 // Route of the newest captured work: the navigation event that opened a page can arrive after the page started loading.
 // Home's addresses count as one: its tab is drawn in the frame of the click, before the address names it.
 const place=()=>!host.document ? null : isHomeAddress(host.location.hash)?'home':host.location.pathname+host.location.hash;
 let workRoute=place();
 const lanes=new Map<string,number>();const removers:(()=>void)[]=[];
 const identityLease = (): Lease => {
  const api=host.ApiClient, epoch=JE.session?.getEpoch();
  const serverId=()=>typeof api?.serverId==='function'?api.serverId():api?.serverId;
  const identity=api?.getCurrentUserId(),server=api?.serverAddress?.(),base=api?.getUrl('/'),token=api?.accessToken?.(),id=serverId();
  return {current:()=>!disposed && !!host.document && host.ApiClient===api
   && (epoch===undefined || JE.session?.isCurrent(epoch)===true)
   && api?.getCurrentUserId()===identity && api?.serverAddress?.()===server
   && api?.getUrl('/')===base && api?.accessToken?.()===token && serverId()===id};
 };
 const owner:Runtime={cleanup(callback){removers.push(callback);},installed:new Set(),
 captureIdentity:identityLease,
 capture(lane){
  const version=generation,identity=identityLease();
  const route=workRoute=place();
  const container=P.state ? activeContainer(P.state) : document.getElementById('je-downloads-container');
  const serial=lane?(lanes.get(lane)||0)+1:0;if(lane)lanes.set(lane,serial);
  // The address is read last: a page that is closed has none any more.
  const here=()=>!disposed && identity.current()
   && (!container || container.isConnected && !container.closest('.hide, [hidden]') && (!container.closest('.tabContent') || container.closest('.tabContent')?.classList.contains('is-active')===true))
   && place()===route;
  return {here,current:()=>generation===version && (!lane||lanes.get(lane)===serial) && here()};
 },
 invalidate(){generation++;if(P.state){P.state.isLoading=false;}},
 listen(target,event,callback,capture=false){target.addEventListener(event,callback,capture);removers.push(()=>target.removeEventListener(event,callback,capture));},
 dispose(){disposed=true;owner.invalidate();removers.splice(0).forEach(remove=>remove());if(P.state?.pollTimer){clearInterval(P.state.pollTimer);P.state.pollTimer=null;}}
 };
 P.runtime=owner;
 const navigated=()=>{if(place()!==workRoute)owner.invalidate();};
 owner.listen(host,'hashchange',navigated);
 owner.listen(host,'popstate',navigated);
 owner.listen(host,'je:navigate',navigated);
 owner.listen(document,'viewhide',event=>{if(event.target instanceof Element && (event.target.id==='je-downloads-page'||event.target.contains(P.state ? activeContainer(P.state) : document.getElementById('je-downloads-container'))))owner.invalidate();});
 JE.core?.lifecycle?.register('arr-requests-page').track(()=>owner.dispose());
 return owner;
}
