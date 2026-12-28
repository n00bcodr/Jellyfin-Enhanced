import {catchupHost} from './host';
import {currentLease, array, object, string} from '../shared/wire';
import type {CatchHost} from './host';
import type {SocialApi, RequestOptions} from '../activity/public-api';
import type {CatchRuntime, State, Item, Image, Gesture, Mode, Options, Pile, Swipe} from './types';
import {readItems} from './model';
import {createWrites} from './catchup-writes';

/** Titles in a random batch; then titles per page, and pages at most, when a batch had nothing to show. */
const RANDOM_PAGE=40, LIST_PAGE=200, LIST_PAGES=50;
/** Dismissed titles whose numbers are asked for at once: their ids are in the address. */
const LEARN_PAGE=100;
/** How long a pile can be gone on with: one that was left (somebody watches a film from it and comes back), and one that was read ahead. */
const KEPT_MS=6*60*60_000, AHEAD_MS=5*60_000;
/** Read just now, as the pointer came to the button: nothing in it can have been watched since. */
const FRESH_MS=5000;
const newPile = (mode: Mode): Pile => ({mode,queue:[],seen:new Set(),loading:false,exhausted:false,at:performance.now()});
/** The core entry alone owns the mutable runtime. Other bundles consume its facade. */
function createCatchUp(JE: CatchHost, api: () => SocialApi, navigate: (id: string) => void): CatchRuntime {
 const state: State = {...newPile('Movie'), undoStack:[], undoStacks:{}, undoUser:'', dismissed:new Set(), pickerOpen:false};
 let generation=0;
 const lease = () => {const captured=generation, current=currentLease(JE.session, api); return () => captured===generation && current();};
 const reset = () => {generation++; state.loading=false; state.exhausted=false; state.queue=[]; state.seen=new Set(); state.undoStack=[]; state.pickerOpen=false;};
 const personLease = () => currentLease(JE.session, api);
 const userId=()=>api().getCurrentUserId();
 const jf=(path:string, options?:RequestOptions)=>JE.core.api.jf(path,{skipCache:true,...options});
 const tt=(key:string, fallback:string, params?:Record<string,string|number>)=>{const out=JE.t?.(key,params); return out && out!==key ? out : Object.entries(params || {}).reduce((s,[k,v])=>s.split(`{${k}}`).join(String(v)),fallback);};
 function h<K extends keyof HTMLElementTagNameMap>(tag:K, cls?:string, text?:string|null):HTMLElementTagNameMap[K] {const e=document.createElement(tag); if(cls)e.className=cls; if(text!=null)e.textContent=text; return e;}
 const icons: Record<string,string>={undo:'undo',x:'close',info:'info_outline',bookmark:'bookmark_border',check:'check',activity:'history',refresh:'refresh'};
 const icon=(name:string)=>{const i=h('i','material-icons',icons[name]); i.setAttribute('aria-hidden','true'); return i;};
 const imageOf=(item:Item):Image|null=>item.ImageTags?.Primary ? {id:item.Id,tag:item.ImageTags.Primary} : item.SeriesPrimaryImageTag && item.SeriesId ? {id:item.SeriesId,tag:item.SeriesPrimaryImageTag} : null;
 const imageUrl=(im:Image|null,width:number)=>im ? api().getUrl(`/Items/${im.id}/Images/Primary`,{maxWidth:width,quality:85,tag:im.tag}) : '';
 // Preserve the baseline per-user storage key and saved dismissals. Never write it from a stale action.
 const legacyKey=()=>`je-catchup-dismissed-${userId()}`;
 const dismissKey=()=>`${legacyKey()}:${encodeURIComponent(api().getUrl('/'))}`;
 function storedDismissed() {
  const key=dismissKey(), saved=localStorage.getItem(key); if(saved!==null)return saved;
  const legacy=legacyKey(), owner=localStorage.getItem(`${legacy}:server`), server=api().getUrl('/');
  if(owner!==null && owner!==server)return '[]';
  const old=localStorage.getItem(legacy)||'[]'; array(JSON.parse(old),string);
  try {localStorage.setItem(`${legacy}:server`,server); localStorage.setItem(key,old);} catch { /* retain readable legacy data when storage is full */ } return old;
 }
 const readDismissed=()=>new Set(array(JSON.parse(storedDismissed()),string));
 // Jellyfin gives a film whose file was replaced a new id, so which film a dismissed id was is kept too, under a key of its own:
 // the list of ids is all that earlier versions know, and what one of them takes off it counts no more here either.
 const numbersKey=()=>`${dismissKey()}:numbers`;
 let numbers=new Map<string,string>(), dismissedNumbers=new Set<string>();
 const asked=new Set<string>();
 // TMDB numbers films and shows separately. 0 is no number, as on the server (ArrivingTitles.KeyOf).
 const numberOf=(item:Item)=>{const tmdb=item.ProviderIds?.Tmdb, kind=item.Type==='Movie' ? 'movie' : item.Type==='Series' ? 'tv' : ''; return tmdb && kind && /^\d+$/.test(tmdb) && Number(tmdb)>0 ? `${kind}:${tmdb}` : '';};
 const countNumbers=()=>{numbers=new Map([...numbers].filter(([id,number])=>number && state.dismissed.has(id)));dismissedNumbers=new Set(numbers.values());};
 /** Adds what is stored: another tab can have learned some since. */
 function readNumbers() {try {for(const [id,number] of Object.entries(object(JSON.parse(localStorage.getItem(numbersKey())||'{}'))))if(!numbers.has(id))numbers.set(id,string(number));} catch { /* blocked, or not a list: what this tab knows */ }}
 function loadDismissed() {
  try {state.dismissed=readDismissed();} catch {state.dismissed=new Set();}
  numbers=new Map(); readNumbers(); countNumbers();
 }
 function saveNumbers(list: Set<string>) {countNumbers(); try {localStorage.setItem(numbersKey(),JSON.stringify(Object.fromEntries([...numbers].filter(([id])=>list.has(id)))));} catch { /* blocked storage */ }}
 /** The list is read again for it: another tab can have changed it since. */
 function dismiss(item:Item, back=false) {
  const id=item.SeriesId||item.Id, number=numberOf(item);
  readNumbers();
  if(!back && number && !item.SeriesId)numbers.set(id,number);
  const change=(list: Set<string>)=>{if(!back){list.add(id);return;} list.delete(id); for(const [other,its] of numbers)if(its===number)list.delete(other);};
  change(state.dismissed);
  let list=state.dismissed; try {list=readDismissed(); change(list);} catch { /* blocked, or not a list: what this tab knows */ }
  for(const other of list)state.dismissed.add(other);
  try {localStorage.setItem(dismissKey(),JSON.stringify([...list]));} catch { /* blocked storage */ }
  saveNumbers(list);
 }
 async function learnNumbers() {
  const current=personLease(), unknown=[...state.dismissed].filter(id=>!numbers.has(id)&&!asked.has(id));
  let learned=false;
  for(let at=0;at<unknown.length;at+=LEARN_PAGE) {
   const ids=unknown.slice(at,at+LEARN_PAGE);
   for(const id of ids)asked.add(id);
   let items: Item[];
   try {items=readItems(await jf(`/Items?userId=${userId()}&Ids=${ids.map(id=>encodeURIComponent(id)).join(',')}&Fields=ProviderIds&EnableImages=false&EnableUserData=false&EnableTotalRecordCount=false`));}
   catch(e) {if(current())for(const id of ids)asked.delete(id); throw e;}
   if(!current())return false;
   const found=items.filter(item=>state.dismissed.has(item.Id)&&numberOf(item));
   if(!found.length)continue;
   learned=true; readNumbers();
   for(const item of found)numbers.set(item.Id,numberOf(item));
   let list=state.dismissed; try {list=readDismissed();} catch { /* blocked, or not a list: what this tab knows */ }
   saveNumbers(list);
  }
  return learned;
 }
 const onTheWay=new Set<Swipe>(), newest=new Map<string,Swipe>(), rewinding=new Map<string,Promise<void>>();
 const isHidden=(item:Item)=>state.dismissed.has(item.Id) || !!(item.SeriesId && state.dismissed.has(item.SeriesId)) || dismissedNumbers.has(numberOf(item)) || [...onTheWay].some(s=>!s.cancelled && s.dir==='right' && s.item.Id===item.Id);
 async function refill(into: Pile=state, current=lease()) {
  if(into.loading)return 0;
  into.loading=true;
  try {
   const page=async (part:Record<string,string>)=>{
    const query=new URLSearchParams({IncludeItemTypes:into.mode,Recursive:'true',Filters:'IsUnplayed',EnableTotalRecordCount:'false',...part,Fields:'Overview,Genres,CommunityRating,RunTimeTicks,ProductionYear,ChildCount,ProviderIds',ImageTypeLimit:'1',EnableImageTypes:'Primary'});
    const answer=await jf(`/Items?userId=${userId()}&${query}`), items=readItems(answer);
    if(!current())return null;
    let added=0;
    for(const item of items)if(!into.seen.has(item.Id)&&!isHidden(item)&&imageOf(item)){into.seen.add(item.Id);into.queue.push(item);added++;}
    into.at=performance.now();
    // Fewer than asked for: the list ends here. Counting it takes Jellyfin as long as reading the page.
    return {added,end:Number(part.StartIndex ?? 0)+items.length,last:items.length<Number(part.Limit)};
   };
   const random=await page({SortBy:'Random',Limit:String(RANDOM_PAGE)});
   if(!random || random.added || into.exhausted)return random?.added ?? 0;
   // Only dismissed, seen or poster-less titles in the sample: go through the list in a fixed order (random pages
   // repeat titles) until one is left to show. Once the whole list held none, only the samples go on.
   for(let start=0, pages=0, last=random.last;!last && pages<LIST_PAGES;pages++) {
    const next=await page({SortBy:'SortName,DateCreated',SortOrder:'Ascending',Limit:String(LIST_PAGE),StartIndex:String(start)});
    if(!next || next.added)return next?.added ?? 0;
    start=next.end; last=next.last;
   }
   into.exhausted=true;
   return 0;
  } finally {if(current())into.loading=false;}
 }
 // The piles of the tabs that are not open: what was left when one was closed (`kept`), or what was read ahead.
 interface Aside {pile:Pile; kept?:boolean; coming?:Promise<void>|undefined}
 const aside=new Map<Mode,Aside>();
 // What was hidden, or shown again, on another page: the lists are read again.
 const drop=()=>aside.clear();
 const put=(mode:Mode,entry:Aside)=>{aside.set(mode,entry);window.addEventListener('je-hidden-content-changed',drop,{once:true});};
 const usable=(mode:Mode)=>{const found=aside.get(mode); if(found && performance.now()-found.pile.at<(found.kept ? KEPT_MS : AHEAD_MS))return found; aside.delete(mode); return undefined;};
 function ahead(mode: Mode) {
  if(usable(mode))return;
  const pile=newPile(mode), entry: Aside={pile};
  put(mode,entry);
  entry.coming=refill(pile,personLease()).then(()=>{entry.coming=undefined;},()=>{if(aside.get(mode)===entry)aside.delete(mode);});
 }
 function keep(shown: Item[]) {
  const {mode,seen,exhausted}=state, queue=[...shown,...state.queue];
  // As many as one question about them can name (unwatched); the others can come again.
  for(const item of queue.splice(RANDOM_PAGE))seen.delete(item.Id);
  if(queue.length)put(mode,{kept:true,pile:{mode,queue,seen,exhausted,at:performance.now(),loading:false}});
 }
 function shelve(mode: Mode, item: Item, back: boolean) {
  const pile=usable(mode)?.pile; if(!pile)return;
  pile.queue=pile.queue.filter(q=>q.Id!==item.Id);
  if(back){pile.queue.unshift(item);pile.seen.add(item.Id);}
 }
 function take() {
  const found=usable(state.mode); if(!found)return null;
  if(found.coming)return found.coming;
  aside.delete(state.mode);
  const {queue,seen,exhausted,at}=found.pile;
  if(!queue.length)return null;
  Object.assign(state,{queue,seen,exhausted,at});
  return found.kept || performance.now()-at>FRESH_MS ? 'old' : 'fresh';
 }
 const unwatched=async (items: readonly Item[])=>new Set(readItems(await jf(`/Items?userId=${userId()}&Ids=${items.map(item=>item.Id).join(',')}&Filters=IsUnplayed&EnableImages=false&EnableTotalRecordCount=false`)).map(item=>item.Id));
 const {send, withdraw, rewind}=createWrites(JE,api,jf);
 const ACT_NAME:Record<Gesture,string>={right:'watched',left:'dismiss',up:'watchlist',down:'open'};
 const logEvent=(event:unknown)=>{JE.core.api.plugin('/catchup/event',{method:'POST',body:event,skipRetry:true}).catch(()=>{});};
 const logSwipe=(item:Item,dir:Gesture,opts:Options|null|undefined,ok:boolean)=>logEvent({type:'swipe',action:ACT_NAME[dir],itemId:item.Id,ok,seasons:dir==='right'&&item.Type==='Series'?(opts?.numbers??['all']):undefined});
 return {LOG:'🪼 Jellyfin Enhanced: Catch Up:',state,tt,h,icon,userId,jf,imageOf,imageUrl,navigateToItem:navigate,loadDismissed,dismiss,learnNumbers,isHidden,refill:()=>refill(),onTheWay,newest,rewinding,send,withdraw,rewind,ahead,keep,shelve,take,unwatched,forget:()=>{drop();asked.clear();numbers.clear();dismissedNumbers.clear();onTheWay.clear();newest.clear();rewinding.clear();},ACT_NAME,logEvent,logSwipe,reset,lease};
}
const {ctx, getApi, Emby}=catchupHost();
const JE=ctx?.core;
if(ctx && JE?.pluginConfig?.CatchUpEnabled) {
 // ctx.own.catchUp creates JE.internals on first access (host.ts), as `JE.internals=JE.internals||{}` did here.
 if(!ctx.own.catchUp) {
  const runtime=createCatchUp(JE,()=>{const api=getApi();if(!api)throw Error('Jellyfin API unavailable');return api;},id=>{try {if(Emby?.Page?.showItem){Emby.Page.showItem(id);return;}}catch{} window.location.hash=`#!/details?id=${id}`;});
  ctx.own.catchUp=runtime;
  // A rewind must never undo the previous user's swipe on this account: their per-tab history goes too.
  JE.session?.onUserChange('catchup',()=>{runtime.deck?.dispose();runtime.reset();runtime.forget();runtime.state.dismissed.clear();runtime.state.undoStacks={};});
 }
}
