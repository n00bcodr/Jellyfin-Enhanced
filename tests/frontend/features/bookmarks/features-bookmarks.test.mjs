import {installBookmarkPersistenceFixture} from '../../helpers/bookmark-persistence.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, plain } from '../../helpers/harness.mjs';

/**
 * Loads the real settings saver and bookmarks. `save` answers each user-settings POST made through
 * ApiClient.ajax (reject it to fail the save); `routes.items` answers item lookups.
 */
function setup(t, bookmarks = {}, save = async()=>{}) {
  const events=[],toasts=[];
  const routes={save,items:null};
  const ajax=request=>{
    if(request.type==='POST'&&request.url.includes('/JellyfinEnhanced/user-settings/user-a/'))return routes.save(request.url.split('/').pop(),JSON.parse(request.data));
    if(routes.items)return routes.items(request);
    throw new Error(`Unexpected request: ${request.url}`);
  };
  const h=createHarness({JE:{pluginConfig:{BookmarksEnabled:true},userConfig:{bookmark:{bookmarks}},t:key=>key,toast:message=>toasts.push(message),escapeHtml:value=>String(value)},apiClient:{ajax}});
  const bindBookmarks = installBookmarkPersistenceFixture(h, (...args) => routes.save(...args));
  t.after(()=>h.close());
  h.document.addEventListener('je-bookmarks-updated',e=>events.push(e.detail.reason));
  h.load('tags/rating-sources.js'); h.load('enhanced/config.js');
  h.load('enhanced/bookmarks/bookmarks.js');
  return {...h,bindBookmarks,events,toasts,routes,api:h.JE.bookmarks};
}
/** Answers each user-settings save with a promise the test settles, in call order. */
function controlledSaves(){
  const calls=[];
  return {calls,save:(file,data)=>new Promise((resolve,reject)=>calls.push({data,resolve,reject})),
    async next(count){for(let i=0;calls.length<count&&i<200;i++)await new Promise(done=>setImmediate(done));assert.equal(calls.length,count);return calls[count-1];}};
}
const settle=async(until,limit=200)=>{for(let i=0;!until()&&i<limit;i++)await new Promise(done=>setImmediate(done));assert.ok(until(),'condition never became true');};
test('bookmarks remain inactive when feature is disabled',t=>{
  const h=createHarness({JE:{pluginConfig:{BookmarksEnabled:false}}});t.after(()=>h.close());
  h.load('enhanced/bookmarks/bookmarks.js');
  assert.equal(h.JE.bookmarks,undefined);
  assert.equal(h.JE.initializeBookmarks,undefined);
});
test('bookmark lookup prefers exact item IDs and ignores corrupt entries',t=>{
  const h=setup(t,{exact:{itemId:'current',tmdbId:'42'},other:{itemId:'old',tmdbId:'42'},bad:null,legacy:34});
  const result=h.api.findForItem('current','42');
  assert.deepEqual(Array.from(result.bookmarks,b=>b.id),['exact']);
  assert.equal(result.hasIdMismatch,false);
  assert.equal(result.providerMatches.length,1);
});
test('episode provider fallback excludes other episodes and seasons but retains legacy records',t=>{
  const h=setup(t,{same:{itemId:'old',tmdbId:'42',seasonNumber:2,episodeNumber:3},episode:{tmdbId:'42',seasonNumber:2,episodeNumber:4},season:{tmdbId:'42',seasonNumber:1,episodeNumber:3},legacy:{tvdbId:'tv42'}});
  const result=h.api.findForItem('new','42','tv42',2,3);
  assert.deepEqual(Array.from(result.bookmarks,b=>b.id),['same','legacy']);
  assert.equal(result.hasIdMismatch,true);
});
test('bookmark update/delete persist and emit only successful changes',async t=>{
  const saved=[]; const h=setup(t,{one:{itemId:'item',label:'old'}},async(file,data)=>saved.push([file,plain(data)]));
  assert.equal(await h.api.update('missing',{}),false);
  assert.equal(await h.api.delete('missing'),null);
  assert.equal(saved.length,0);
  assert.equal(await h.api.update('one',{label:'new'}),true);
  assert.equal(saved[0][0],'bookmark.json');
  assert.equal(saved[0][1].bookmarks.one.label,'new');
  assert.equal(await h.api.delete('one'),true);
  assert.deepEqual(h.events,['update','delete']);
  assert.equal(Object.keys(h.JE.userConfig.bookmark.bookmarks).length,0);
});
for(const operation of ['update','delete']){
  test(`failed bookmark ${operation} restores in-memory record without emitting success`,async t=>{
    const original={itemId:'item',label:'keep',updatedAt:'old'};
    const h=setup(t,{one:{...original}},async()=>{throw new Error('offline');});
    h.expectConsoleError(new RegExp(`Failed to ${operation} bookmark`));
    assert.equal(await h.api[operation]('one',{label:'lost'}),false);
    assert.deepEqual(plain(h.JE.userConfig.bookmark.bookmarks.one),original);
    assert.deepEqual(h.events,[]);
  });
}
test('saveUserSettings rejects only for callers that opt in',async t=>{
  let fail=true;const h=setup(t,{},async()=>{if(fail)throw new Error('offline');});
  h.JE.userConfig.settingsRevision = 'fixture-loaded';
  h.expectConsoleError(/Failed to save settings\.json/);
  assert.equal(await h.JE.saveUserSettings('settings.json',{a:1}),undefined);
  await assert.rejects(h.JE.saveUserSettings('settings.json',{a:1},{throwOnError:true}),/offline/);
  fail=false;
  await h.JE.saveUserSettings('settings.json',{a:1},{throwOnError:true});
  h.window.ApiClient.getCurrentUserId=()=>null;
  await assert.rejects(h.JE.saveUserSettings('settings.json',{a:2},{throwOnError:true}),/User ID not available/);
});
test('bookmark sync preserves originals, offsets timestamps and rolls back failed copies',async t=>{
  let fail=false;
  const h=setup(t,{old:{itemId:'old-item',timestamp:5,label:'scene'}},async()=>{if(fail)throw new Error('offline');});
  const result=await h.api.syncBookmarks([{id:'old',...h.JE.userConfig.bookmark.bookmarks.old}],{itemId:'new-item',tmdbId:'42'},-10);
  assert.equal(result[0].timestamp,0);
  assert.equal(result[0].syncedFrom,'old-item');
  assert.equal(h.JE.userConfig.bookmark.bookmarks.old.itemId,'old-item');
  const before=plain(h.JE.userConfig.bookmark.bookmarks);
  fail=true;
  h.expectConsoleError(/Failed to sync bookmarks/);
  await assert.rejects(h.api.syncBookmarks([result[0]],{itemId:'another'},2),/offline/);
  assert.deepEqual(plain(h.JE.userConfig.bookmark.bookmarks),before);
  assert.deepEqual(h.events,['sync']);
});
test('adding bookmark without active item fails gracefully',async t=>{
  const h=setup(t); assert.equal(await h.api.add(12),null);assert.deepEqual(h.events,[]);
});
for(const operation of ['update','delete']) {
 test(`old-user failed bookmark ${operation} cannot restore data into new-user store`,async t=>{
  let reject;
  const h=setup(t,{one:{itemId:'secret',label:'old-user'}},()=>new Promise((_,r)=>{reject=r;}));
  const pending=h.api[operation]('one',{label:'new'});
  await new Promise(done=>setImmediate(done));
  h.JE.userConfig={bookmark:{bookmarks:{}}};
  h.expectConsoleError(new RegExp(`Failed to ${operation} bookmark`));
  reject(new Error('offline'));
  assert.equal(await pending,false);
  assert.deepEqual(plain(h.JE.userConfig.bookmark.bookmarks),{});
 });
}
test('bookmark item lookup resolving after a user switch cannot add old-user data',async t=>{
 let resolve;let saves=0;
 const h=setup(t,{},async()=>{saves++;});
 h.document.body.innerHTML='<div class="videoOsdBottom"><button class="btnUserRating" data-id="secret"></button></div>';
 h.routes.items=()=>new Promise(r=>{resolve=r;});
 const pending=h.api.add(5);
 h.JE.userConfig={bookmark:{bookmarks:{}}};
 resolve({Items:[{Id:'secret',Name:'Secret movie',Type:'Movie',ProviderIds:{Tmdb:'42'}}]});
 assert.equal(await pending,null);
 assert.equal(saves,0);assert.deepEqual(plain(h.JE.userConfig.bookmark.bookmarks),{});
});
for(const operation of ['add','update','delete','syncBookmarks'])for(const failure of [false,true]){
 test(`bookmark ${operation} ${failure?'failure':'success'} after logout leaves absent config untouched`,async t=>{
  let resolve,reject;const h=setup(t,{one:{itemId:'old',timestamp:5}},()=>new Promise((a,b)=>{resolve=a;reject=b;}));
  h.document.body.innerHTML='<div class="videoOsdBottom"><button class="btnUserRating" data-id="item"></button></div>';
  h.routes.items=async()=>({Items:[{Id:'item',Name:'Movie',Type:'Movie'}]});
  const pending=operation==='add'?h.api.add(5):operation==='syncBookmarks'?h.api.syncBookmarks([{id:'one',itemId:'old',timestamp:5}],{itemId:'new'}):h.api[operation]('one',{label:'updated'});
  await new Promise(done=>setImmediate(done));
  h.JE.userConfig={};
  if(failure){h.expectConsoleError(new RegExp(`Failed to ${operation==='add'?'save':operation==='syncBookmarks'?'sync':operation} bookmark`));reject(new Error('offline'));if(operation==='add'||operation==='syncBookmarks')await assert.rejects(pending,/offline/);else assert.equal(await pending,false);}else{resolve();await pending;}
  assert.deepEqual(h.JE.userConfig,{});assert.deepEqual(h.events,[]);
 });
}
test('bookmark metadata cached for one user is fetched again after account switch',async t=>{
 const h=setup(t);let calls=0;
 h.document.body.innerHTML='<div class="videoOsdBottom"><button class="btnUserRating" data-id="item"></button></div>';
 h.routes.items=async()=>{calls++;return {Items:[{Id:'item',Name:calls===1?'Private name':'Redacted',Type:'Movie'}]};};
 assert.equal((await h.api.add(1)).name,'Private name');
 h.JE.userConfig={bookmark:{bookmarks:{}}};h.bindBookmarks();
 assert.equal((await h.api.add(2)).name,'Redacted');assert.equal(calls,2);
});
test('stale episode metadata cannot start a secondary series lookup as the old user',async t=>{
 let resolve,calls=0;const h=setup(t);h.document.body.innerHTML='<div class="videoOsdBottom"><button class="btnUserRating" data-id="episode"></button></div>';
 h.routes.items=()=>{calls++;return new Promise(r=>{resolve=r;});};const pending=h.api.add(5);h.JE.userConfig={};resolve({Items:[{Id:'episode',Type:'Episode',SeriesId:'private-series'}]});assert.equal(await pending,null);assert.equal(calls,1);
});

// Overlapping mutations: the first save fails and the second succeeds. Memory must end
// equal to what the server holds, or the next save resurrects or drops a bookmark.
test('overlapping bookmark deletes cannot resurrect a record the server no longer has',async t=>{
  const saves=controlledSaves();const h=setup(t,{a:{itemId:'one'},b:{itemId:'two'}},saves.save);
  h.expectConsoleError(/Failed to delete bookmark/);
  const first=h.api.delete('a'),second=h.api.delete('b');
  (await saves.next(1)).reject(new Error('offline'));
  (await saves.next(2)).resolve();
  assert.deepEqual([await first,await second],[false,true]);
  assert.deepEqual(Object.keys(h.JE.userConfig.bookmark.bookmarks),['a']);
  assert.deepEqual(Object.keys(saves.calls[1].data.bookmarks),['a']);
  assert.deepEqual(h.events,['delete']);
});
test('overlapping bookmark adds leave memory equal to the saved set',async t=>{
  const saves=controlledSaves();const h=setup(t,{},saves.save);
  h.document.body.innerHTML='<div class="videoOsdBottom"><button class="btnUserRating" data-id="item"></button></div>';
  h.routes.items=async()=>({Items:[{Id:'item',Name:'Movie',Type:'Movie'}]});
  h.expectConsoleError(/Failed to save bookmark/);
  const first=h.api.add(1),second=h.api.add(2);const firstFailure=assert.rejects(first,/offline/);
  (await saves.next(1)).reject(new Error('offline'));
  (await saves.next(2)).resolve();
  await firstFailure;const added=await second;
  assert.deepEqual(Object.keys(h.JE.userConfig.bookmark.bookmarks),[added.id]);
  assert.deepEqual(Object.keys(saves.calls[1].data.bookmarks),[added.id]);
  assert.equal(h.JE.userConfig.bookmark.bookmarks[added.id].timestamp,2);
});
// Each mutation is queued behind a pending delete; another user signs in before it runs. Its
// save would go to the new user's bookmark.json, so it must not run at all.
for(const operation of ['update','deleteAll','backfill']){
 test(`a queued bookmark ${operation} does not run for a user who signed in meanwhile`,async t=>{
  const saves=controlledSaves();const h=setup(t,{a:{itemId:'one'},b:{itemId:'two',mediaType:'tv'}},saves.save);
  h.routes.items=async()=>({Items:[{Id:'two',Type:'Episode',ParentIndexNumber:1,IndexNumber:2,ProviderIds:{}}]});
  const first=h.api.delete('a');
  const second=operation==='update'?h.api.update('b',{label:'later'}):operation==='deleteAll'?h.api.deleteAll():h.api.backfillEpisodeMetadata();
  const saveA=await saves.next(1);await ticks(); // the backfill's episode lookup finishes and it queues
  saveA.resolve();
  const next={bookmark:{bookmarks:{mine:{itemId:'x'}}}};h.JE.userConfig=next;
  // Settle any save a regression issues for the new user, so it fails rather than hangs.
  const results=Promise.all([first,second]);await ticks();saves.calls.slice(1).forEach(call=>call.resolve());
  assert.deepEqual(await results,[true,operation==='backfill'?undefined:false]);
  assert.equal(saves.calls.length,1);
  assert.equal(h.JE.userConfig,next);assert.deepEqual(plain(next.bookmark.bookmarks),{mine:{itemId:'x'}});
 });
}
/** Loads the replacement modal and migrates `group` to the single offered item. */
async function migrate(h,group,name='New cut'){
  const replacement={Id:'new-item-0000000000000000',Name:name,Type:'Movie',ProviderIds:{Tmdb:'42'}};
  h.routes.items=async()=>({Items:[replacement]});
  await offer(h,group,()=>[replacement]);
  h.document.querySelector('.replacement-option').click();
  h.document.querySelector('.je-bookmark-btn-submit').click();
}
/** Opens the replacement modal for `group`; `answer` returns the items for each library URL. */
async function offer(h,group,answer){
  const urls=[];
  h.JE.core={api:{fetch:async url=>{urls.push(new URL(url));return {Items:answer(new URL(url))};}}};h.window.ApiClient.getImageUrl=()=>'';
  h.load('enhanced/bookmarks/bookmarks-library-replacements.js');
  await h.JE.internals.bookmarksLibrary.findAndOfferReplacement(group,h.document.createElement('button'));
  return urls;
}
const shownNames=h=>Array.from(h.document.querySelectorAll('.replacement-option-name'),el=>el.textContent);
const episode=(Id,ParentIndexNumber,IndexNumber,extra={})=>({Id,Name:Id,Type:'Episode',ParentIndexNumber,IndexNumber,...extra});
// Upstream c82129f0's tests. The whole-library check differs: this tree pages through the library (Limit and
// StartIndex) where upstream asks for every item at once, so it checks that a full page asks for the next one.
test('replacement search covers the whole library and asks for provider IDs',async t=>{
  const h=setup(t);
  const filler=Array.from({length:500},(_,i)=>({Id:`f${i}`,Name:`Filler ${i}`,Type:'Movie',ProviderIds:{Tmdb:'7'}}));
  const urls=await offer(h,{details:{itemId:'old',tmdbId:'42',mediaType:'movie',name:'Film'},bookmarks:[]},url=>url.searchParams.get('StartIndex')==='0'?filler:[
    {Id:'a',Name:'Match',Type:'Movie',ProviderIds:{Tmdb:'42'}},{Id:'b',Name:'Other',Type:'Movie',ProviderIds:{Tmdb:'7'}}]);
  assert.equal(urls[0].searchParams.get('Fields'),'ProviderIds');
  assert.deepEqual(urls.map(url=>url.searchParams.get('StartIndex')),['0','500']);
  assert.deepEqual(shownNames(h),['Match']);
});
test('replacement search finds an episode through its show and skips missing placeholders',async t=>{
  const h=setup(t);
  await offer(h,{details:{itemId:'old',tmdbId:'42',mediaType:'tv',seasonNumber:2,episodeNumber:3,name:'Ep'},bookmarks:[]},url=>
    url.pathname.endsWith('/Episodes')
      ?[episode('wrong',2,4),episode('missing',2,3,{LocationType:'Virtual'}),episode('right',2,3)]
      :[{Id:'show',Name:'Show',Type:'Series',ProviderIds:{Tmdb:'42'}}]);
  assert.deepEqual(shownNames(h),['right']);
});
test('replacement search falls back to the episode TVDB ID',async t=>{
  const h=setup(t);
  await offer(h,{details:{itemId:'old',tvdbId:'900',mediaType:'tv',seasonNumber:1,episodeNumber:1,name:'Ep'},bookmarks:[]},url=>
    url.searchParams.get('IncludeItemTypes')==='Episode'?[episode('found',1,1,{ProviderIds:{Tvdb:'900'}})]:[]);
  assert.deepEqual(shownNames(h),['found']);
});
test('an orphaned bookmark can be moved to a hand-picked episode',async t=>{
  const saved=[];
  const h=setup(t,{a:{itemId:'old',timestamp:5,label:'scene'}},async(file,data)=>saved.push(plain(data)));
  // The picked episode is looked up first, then its series.
  const lookups=[episode('second',1,2,{SeriesId:'series',ProviderIds:{Tvdb:'901'}}),{Id:'series',Name:'Show',Type:'Series',ProviderIds:{Tmdb:'55'}}];
  h.routes.items=async()=>({Items:[lookups.shift()]});
  // No saved provider IDs, so nothing matches automatically.
  await offer(h,{details:{itemId:'old',mediaType:'tv',seasonNumber:1,episodeNumber:2,name:'Show'},bookmarks:[{id:'a',itemId:'old',timestamp:5,label:'scene'}]},url=>
    url.pathname.endsWith('/Episodes')?[episode('first',1,1),episode('second',1,2)]:[{Id:'series',Name:'Show',Type:'Series'}]);
  assert.deepEqual(shownNames(h),[]);
  const submit=h.document.querySelector('.je-bookmark-btn-submit');
  h.document.querySelector('.je-replacement-search').dispatchEvent(new h.window.Event('submit',{cancelable:true}));
  await settle(()=>shownNames(h).length===1);
  h.document.querySelector('.replacement-option').click();
  assert.equal(submit.disabled,true,'a series cannot receive bookmarks');
  await settle(()=>shownNames(h).length===2);
  assert.deepEqual(shownNames(h),['second','first']);
  h.document.querySelector('.replacement-option').click();submit.click();
  await settle(()=>saved.length===1);
  assert.deepEqual(Object.values(saved[0].bookmarks).map(bm=>[bm.itemId,bm.tmdbId,bm.tvdbId,bm.seasonNumber,bm.episodeNumber,bm.timestamp]),[['second','55','901',1,2,5]]);
});
// This tree's addition: a failed lookup is not shown as "no replacement found".
test('a failed replacement search says so in the modal, and a hand search can still be made',async t=>{
  const h=setup(t);
  h.expectConsoleError(/Failed to search for replacement/);
  let fail=true;
  await offer(h,{details:{itemId:'old',tmdbId:'42',mediaType:'movie',name:'Film'},bookmarks:[]},()=>{if(fail)throw new Error('offline');return [{Id:'a',Name:'Film',Type:'Movie'}];});
  const options=h.document.querySelector('.je-replacement-options');
  assert.equal(options.textContent.trim(),'bookmark_search_failed');
  fail=false;
  h.document.querySelector('.je-replacement-search').dispatchEvent(new h.window.Event('submit',{cancelable:true}));
  await settle(()=>shownNames(h).length===1);
  assert.deepEqual(shownNames(h),['Film']);
});
const orphanGroup=bookmarks=>({details:{itemId:'old-item-0000000000000000',tmdbId:'42',mediaType:'movie',name:'Old cut'},bookmarks:Object.entries(bookmarks).map(([id,bm])=>({id,...bm}))});
test('failed bookmark migration keeps the old group, and the next save still persists it',async t=>{
  let fail=true;const saved=[];
  const h=setup(t,{a:{itemId:'old-item-0000000000000000',timestamp:5,label:'scene'},b:{itemId:'old-item-0000000000000000',timestamp:9},keep:{itemId:'other'}},async(file,data)=>{if(fail)throw new Error('offline');saved.push(plain(data));});
  h.expectConsoleError(/Failed to sync bookmarks/);h.expectConsoleError(/Migration failed/);
  const before=plain(h.JE.userConfig.bookmark.bookmarks);
  await migrate(h,orphanGroup({a:before.a,b:before.b}));
  await settle(()=>h.toasts.includes('bookmark_migration_failed'));
  assert.deepEqual(plain(h.JE.userConfig.bookmark.bookmarks),before);
  fail=false;assert.equal(await h.api.update('keep',{label:'edited'}),true);
  assert.deepEqual(Object.keys(saved[0].bookmarks).sort(),['a','b','keep']);
});
test('successful bookmark migration replaces the old group in one save',async t=>{
  const saved=[];const h=setup(t,{a:{itemId:'old-item-0000000000000000',timestamp:5}},async(file,data)=>saved.push(plain(data)));
  await migrate(h,orphanGroup(h.JE.userConfig.bookmark.bookmarks));
  await settle(()=>h.toasts.some(message=>message.startsWith('bookmark_migrated')));
  const records=Object.values(h.JE.userConfig.bookmark.bookmarks);
  assert.equal(saved.length,1);assert.deepEqual(Object.keys(saved[0].bookmarks),Object.keys(h.JE.userConfig.bookmark.bookmarks));
  assert.deepEqual(records.map(bm=>[bm.itemId,bm.timestamp,bm.syncedFrom]),[['new-item-0000000000000000',5,'old-item-0000000000000000']]);
});
test('a replacement item name holding HTML shows in the migration toast as text, never as markup',async t=>{
  const h=setup(t,{a:{itemId:'old-item-0000000000000000',timestamp:5}},async()=>{});
  const name='<img src=x id=pwn onerror="window.pwned=1">';
  // The real escaper, and the translator's raw {param} insertion into a toast rendered as HTML.
  h.load('core/ui-kit.js');
  h.JE.escapeHtml=h.JE.core.ui.escapeHtml;
  h.JE.t=(key,params={})=>Object.entries(params||{}).reduce((text,[k,v])=>text.replace(new RegExp(`{${k}}`,'g'),()=>String(v)),key==='bookmark_migrated'?'Migrated {count} bookmark(s) to {name}':key);
  const shown=[];h.JE.toast=html=>{const el=h.document.createElement('div');el.innerHTML=html;shown.push(el);};
  await migrate(h,orphanGroup(h.JE.userConfig.bookmark.bookmarks),name);
  await settle(()=>shown.some(el=>el.textContent.startsWith('Migrated')));
  const toast=shown.find(el=>el.textContent.startsWith('Migrated'));
  assert.equal(toast.querySelector('img'),null,'no element from the item name');
  assert.equal(toast.textContent,`Migrated 1 bookmark(s) to ${name}`);
});
test('orphan cleanup counts only deletes that were saved',async t=>{
  let fail=true;const h=setup(t,{a:{itemId:'gone'},b:{itemId:'gone'},c:{itemId:'present'}},async()=>{if(fail)throw new Error('offline');});
  h.window.ApiClient.getItem=async(user,id)=>{if(id==='gone')throw new Error('404');return {Id:id};};
  h.expectConsoleError(/Failed to delete bookmark/);
  assert.deepEqual(plain(await h.api.cleanupOrphaned()),{cleaned:0,errors:2});
  assert.deepEqual(Object.keys(h.JE.userConfig.bookmark.bookmarks).sort(),['a','b','c']);
  fail=false;assert.deepEqual(plain(await h.api.cleanupOrphaned()),{cleaned:2,errors:0});
  assert.deepEqual(Object.keys(h.JE.userConfig.bookmark.bookmarks),['c']);
});
test('player bookmark modal reports a failed edit or delete instead of success',async t=>{
  const h=setup(t,{one:{itemId:'item',timestamp:5,label:'old'}},async()=>{throw new Error('offline');});
  h.document.body.innerHTML='<div class="videoOsdBottom"><button class="btnUserRating" data-id="item"></button></div>';
  h.routes.items=async()=>({Items:[{Id:'item',Name:'Movie',Type:'Movie'}]});
  h.expectConsoleError(/Failed to update bookmark/);h.expectConsoleError(/Failed to delete bookmark/);
  await h.api.showModal('edit',{id:'one',...h.JE.userConfig.bookmark.bookmarks.one});
  h.document.querySelector('.je-bookmark-btn-submit').click();
  await settle(()=>h.toasts.length===1);
  h.document.querySelector('.je-bookmark-btn-delete[data-bookmark-id="one"]').click();
  await settle(()=>h.toasts.length===2);
  assert.deepEqual(h.toasts,['toast_bookmark_save_failed','toast_bookmark_delete_failed']);
  assert.equal(h.JE.userConfig.bookmark.bookmarks.one.label,'old');
});

test('player bookmark modal adds one bookmark when Add is clicked again while the first save is pending',async t=>{
  const saves=controlledSaves();const h=setup(t,{},saves.save);
  // With a <video>: a player without one, whose position can't be read, is offered no bookmark (see the end of this file).
  h.document.body.innerHTML='<div class="videoOsdBottom"><button class="btnUserRating" data-id="item"></button></div><div class="videoPlayerContainer"><video></video></div>';
  h.routes.items=async()=>({Items:[{Id:'item',Name:'Movie',Type:'Movie'}]});
  await h.api.showModal('add');
  const add=h.document.querySelector('.je-bookmark-btn-submit');
  add.click();(await saves.next(1));add.click();
  saves.calls[0].resolve();
  await settle(()=>h.toasts.includes('toast_bookmark_updated'));
  for(let i=0;i<50;i++)await new Promise(done=>setImmediate(done));
  assert.equal(saves.calls.length,1);
  assert.equal(Object.keys(h.JE.userConfig.bookmark.bookmarks).length,1);
});

// Episode backfill, delete-all and repeated deletes share the per-owner queue, so
// memory always ends equal to what the server last accepted.
const episodeLookup=(season,episode,tvdb)=>({Items:[{Id:'episode',Type:'Episode',ParentIndexNumber:season,IndexNumber:episode,ProviderIds:tvdb?{Tvdb:tvdb}:{}}]});
const ticks=async(count=10)=>{for(let i=0;i<count;i++)await new Promise(done=>setImmediate(done));};
test('episode backfill queued behind a failing delete also saves the restored record',async t=>{
  const saves=controlledSaves();
  const h=setup(t,{ep:{itemId:'ep-item',mediaType:'tv',tvdbId:'series'},other:{itemId:'movie',mediaType:'movie'}},saves.save);
  let lookups=0;h.routes.items=async()=>{lookups++;return episodeLookup(2,5,'episode');};
  h.expectConsoleError(/Failed to delete bookmark/);
  const deleting=h.api.delete('other');
  await saves.next(1);
  const backfill=h.api.backfillEpisodeMetadata();
  await settle(()=>lookups===1);await ticks();
  saves.calls[0].reject(new Error('offline'));
  assert.equal(await deleting,false);
  (await saves.next(2)).resolve();await backfill;
  assert.deepEqual(Object.keys(saves.calls[1].data.bookmarks).sort(),['ep','other']);
  assert.deepEqual(plain(saves.calls[1].data.bookmarks.ep),{itemId:'ep-item',mediaType:'tv',tvdbId:'episode',seasonNumber:2,episodeNumber:5});
  assert.deepEqual(plain(h.JE.userConfig.bookmark.bookmarks),saves.calls[1].data.bookmarks);
});
test('episode backfill skips a record deleted meanwhile and rolls back a failed save',async t=>{
  let fail=false,release;const saved=[];const gate=new Promise(done=>{release=done;});
  const h=setup(t,{gone:{itemId:'ep-gone',mediaType:'tv'},kept:{itemId:'ep-kept',mediaType:'tv'}},async(file,data)=>{if(fail)throw new Error('offline');saved.push(plain(data));});
  let lookups=0;h.routes.items=async()=>{if(++lookups===1)await gate;return episodeLookup(1,lookups);};
  const backfill=h.api.backfillEpisodeMetadata();
  await settle(()=>lookups===1);
  assert.equal(await h.api.delete('gone'),true);
  release();await backfill;
  assert.deepEqual(saved.map(data=>Object.keys(data.bookmarks)),[['kept'],['kept']]);
  assert.deepEqual(plain(h.JE.userConfig.bookmark.bookmarks),{kept:{itemId:'ep-kept',mediaType:'tv',seasonNumber:1,episodeNumber:2}});

  const failing=setup(t,{ep:{itemId:'ep-item',mediaType:'tv',tvdbId:'series'}},async()=>{throw new Error('offline');});
  failing.routes.items=async()=>episodeLookup(3,4,'episode');
  await failing.api.backfillEpisodeMetadata();
  assert.deepEqual(plain(failing.JE.userConfig.bookmark.bookmarks),{ep:{itemId:'ep-item',mediaType:'tv',tvdbId:'series'}});
});
test('delete-all runs after queued mutations and restores them when its save fails',async t=>{
  const saves=controlledSaves();const h=setup(t,{a:{itemId:'one'},b:{itemId:'two',label:'old'}},saves.save);
  h.expectConsoleError(/Failed to delete all bookmarks/);
  const deleting=h.api.delete('a'),updating=h.api.update('b',{label:'new'}),clearing=h.api.deleteAll();
  const clearFailure=assert.rejects(clearing,/offline/);
  (await saves.next(1)).resolve();
  (await saves.next(2)).resolve();
  const clear=await saves.next(3);assert.deepEqual(clear.data.bookmarks,{});
  clear.reject(new Error('offline'));await clearFailure;
  assert.deepEqual([await deleting,await updating],[true,true]);
  assert.deepEqual(Object.keys(h.JE.userConfig.bookmark.bookmarks),['b']);
  assert.equal(h.JE.userConfig.bookmark.bookmarks.b.label,'new');
  assert.deepEqual(plain(h.JE.userConfig.bookmark.bookmarks),plain(saves.calls[1].data.bookmarks));
});
/** Loads the bookmarks library and renders it into a fresh `.sections.bookmarks` container. */
async function renderLibrary(h){
  h.JE.helpers={getItemCached:async id=>({Id:id,Name:'Movie',Type:'Movie'}),isActiveTabContainer:()=>false};
  h.window.ApiClient.getImageUrl=()=>'';h.window.confirm=()=>true;
  h.load('enhanced/bookmarks/bookmarks-library-render.js');h.load('enhanced/bookmarks/bookmarks-library-items.js');
  const container=h.document.createElement('div');container.className='sections bookmarks';h.document.body.append(container);
  await h.JE.internals.bookmarksLibrary.renderBookmarksLibrary(container);
  return container;
}
test('library delete-all reports a failed save and keeps every bookmark',async t=>{
  const h=setup(t,{a:{itemId:'one',mediaType:'movie',timestamp:1},b:{itemId:'two',mediaType:'movie',timestamp:2}},async()=>{throw new Error('offline');});
  h.expectConsoleError(/Failed to delete all bookmarks/);h.expectConsoleError(/Delete failed/);
  const container=await renderLibrary(h);const button=container.querySelector('.btnDeleteAllBookmarks');
  button.click();assert.equal(button.disabled,true);
  await settle(()=>h.toasts.length===1);
  assert.deepEqual(h.toasts,['bookmark_delete_failed']);
  assert.deepEqual(Object.keys(h.JE.userConfig.bookmark.bookmarks).sort(),['a','b']);
  assert.equal(button.disabled,false);
});
test('a repeated delete of the same bookmark reports nothing to delete rather than a failure',async t=>{
  const saves=controlledSaves();const h=setup(t,{a:{itemId:'one'},b:{itemId:'gone-1'},c:{itemId:'gone-2'}},saves.save);
  const first=h.api.delete('a'),second=h.api.delete('a');
  (await saves.next(1)).resolve();
  assert.deepEqual([await first,await second],[true,null]);
  assert.equal(saves.calls.length,1);
  // Cleanup counts a record that vanished before its delete (b, removed while gone-2 was
  // checked) as neither removed nor an error.
  h.window.ApiClient.getItem=async(user,id)=>{if(id==='gone-2')delete h.JE.userConfig.bookmark.bookmarks.b;throw new Error('404');};
  const cleanup=h.api.cleanupOrphaned();
  (await saves.next(2)).resolve();
  assert.deepEqual(plain(await cleanup),{cleaned:1,errors:0});
  assert.deepEqual(h.JE.userConfig.bookmark.bookmarks,{});
});
test('a delete button for a bookmark already removed elsewhere shows no toast',async t=>{
  const h=setup(t,{a:{itemId:'one',mediaType:'movie',timestamp:1},b:{itemId:'one',mediaType:'movie',timestamp:2}});
  const container=await renderLibrary(h);
  h.document.body.insertAdjacentHTML('beforeend','<div class="videoOsdBottom"><button class="btnUserRating" data-id="one"></button></div>');
  h.routes.items=async()=>({Items:[{Id:'one',Name:'Movie',Type:'Movie'}]});
  await h.api.showModal('edit',{id:'b',...h.JE.userConfig.bookmark.bookmarks.b});
  assert.equal(await h.api.delete('a'),true);assert.equal(await h.api.delete('b'),true);
  const card=container.querySelector('.btnDeleteBookmark[data-bookmark-id="a"]');
  const player=h.document.querySelector('.je-bookmark-btn-delete[data-bookmark-id="b"]');
  card.click();player.click();await ticks();
  assert.equal(card.disabled,false);assert.equal(player.disabled,false);
  assert.deepEqual(h.toasts,[]);
});
test('library and player delete buttons are disabled while their delete is in flight',async t=>{
  const saves=controlledSaves();
  const h=setup(t,{a:{itemId:'one',mediaType:'movie',timestamp:1,label:'x'},b:{itemId:'one',mediaType:'movie',timestamp:2}},saves.save);
  h.expectConsoleError(/Failed to delete bookmark/);
  const container=await renderLibrary(h);
  const card=container.querySelector('.btnDeleteBookmark[data-bookmark-id="a"]');
  card.click();card.click();assert.equal(card.disabled,true);
  (await saves.next(1)).resolve();
  await settle(()=>h.toasts.length===1);await ticks();
  assert.deepEqual(h.toasts,['toast_bookmark_deleted']);assert.equal(saves.calls.length,1);

  h.document.body.insertAdjacentHTML('beforeend','<div class="videoOsdBottom"><button class="btnUserRating" data-id="one"></button></div>');
  h.routes.items=async()=>({Items:[{Id:'one',Name:'Movie',Type:'Movie'}]});
  await h.api.showModal('edit',{id:'b',...h.JE.userConfig.bookmark.bookmarks.b});
  const player=h.document.querySelector('.je-bookmark-btn-delete[data-bookmark-id="b"]');
  player.click();player.click();assert.equal(player.disabled,true);
  (await saves.next(2)).reject(new Error('offline'));
  await settle(()=>h.toasts.length===2);await ticks();
  assert.deepEqual(h.toasts,['toast_bookmark_deleted','toast_bookmark_delete_failed']);
  assert.equal(player.disabled,false);assert.equal(saves.calls.length,2);
});
// The title link stays inside the web client, so it keeps a reverse proxy's base path.
test('library title links to the item in the current web client, not the server root',async t=>{
  const h=setup(t,{a:{itemId:'one',mediaType:'movie',timestamp:1}});
  const container=await renderLibrary(h);
  assert.equal(container.querySelector('.je-bookmark-item-title').getAttribute('href'),'#/details?id=one');
});

// Jellyfin Desktop and Jellyfin Media Player play through mpv: the player page has jellyfin-web's OSD but
// no <video>, so the time comes from the OSD's position text and seeks go through its position slider
// (shared/osd-playback.ts, bundled into bookmarks.js in this tree).
const osdWithoutVideo=position=>`<div id="videoOsdPage" class="page"><div class="videoOsdBottom">
  <div class="osdPositionText">${position}</div><input type="range" step=".01" min="0" max="100" value="0" class="osdPositionSlider">
  <div class="osdDurationText">${position?'-18:55':''}</div><button class="btnUserRating" data-id="item"></button></div></div>
  <div class="videoPlayerContainer"></div>`;
test('without a <video> a player bookmark is placed at, and jumped to through, the OSD position',async t=>{
  const saved=[];
  const h=setup(t,{one:{itemId:'item',timestamp:300,label:'mark'}},async(file,data)=>{saved.push(data);});
  h.document.body.innerHTML=osdWithoutVideo('1:05');
  h.routes.items=async()=>({Items:[{Id:'item',Name:'Movie',Type:'Movie'}]});
  const slider=h.document.querySelector('.osdPositionSlider');const seeks=[];
  slider.addEventListener('change',()=>seeks.push(parseFloat(slider.value)));
  await h.api.showModal('add');
  assert.equal(h.document.getElementById('bookmark-time').value,'1:05');
  h.document.querySelector('.je-bookmark-btn-jump[data-bookmark-id="one"]').click();
  assert.ok(Math.abs(seeks.at(-1)-(300/1200)*100)<0.01);
  assert.equal(h.toasts.at(-1),'toast_jumped_to_bookmark: 5:00');
  await h.api.showModal('add');
  h.document.querySelector('.je-bookmark-btn-submit').click();
  await settle(()=>saved.length===1);
  const added=Object.values(saved[0].bookmarks).find(bm=>bm.label!=='mark');
  assert.equal(added.timestamp,65);
});
test('without a <video> and no position on the OSD, no bookmark is offered at 0:00',async t=>{
  const h=setup(t);
  h.document.body.innerHTML=osdWithoutVideo('');
  h.routes.items=async()=>({Items:[{Id:'item',Name:'Movie',Type:'Movie'}]});
  await h.api.showModal('add');
  assert.equal(h.document.getElementById('bookmark-time'),null);
  assert.deepEqual(h.toasts,['toast_player_unsupported']);
});
test('deleting the only bookmark of the playing item removes its seek-bar marker',async t=>{
  const h=setup(t,{only:{itemId:'item',timestamp:300,label:'scene'}});
  h.document.body.innerHTML=`<div class="videoPlayerContainer"><video></video></div><div class="videoOsdBottom">
    <div class="osdPositionSliderContainer"><input type="range" class="osdPositionSlider"></div><button class="btnUserRating" data-id="item"></button></div>`;
  Object.defineProperty(h.document.querySelector('video'),'duration',{value:1200});
  h.routes.items=async()=>({Items:[{Id:'item',Name:'Movie',Type:'Movie'}]});
  const markers=()=>h.document.querySelectorAll('.videoOsdBottom .je-bookmark-marker').length;
  await h.api.updateMarkers();
  assert.equal(markers(),1);
  await h.api.showModal('edit',{id:'only',...h.JE.userConfig.bookmark.bookmarks.only});
  h.document.querySelector('.je-bookmark-btn-delete[data-bookmark-id="only"]').click();
  await settle(()=>h.toasts.includes('toast_bookmark_deleted'));
  assert.deepEqual(h.JE.userConfig.bookmark.bookmarks,{});
  await settle(()=>markers()===0); // the delete handler's own marker refresh
});
