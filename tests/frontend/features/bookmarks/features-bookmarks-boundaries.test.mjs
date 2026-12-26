import {installBookmarkPersistenceFixture} from '../../helpers/bookmark-persistence.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHarness, plain} from '../../helpers/harness.mjs';
const tick = async () => {for(let i=0;i<15;i++) await new Promise(r=>setImmediate(r));};
function setup(t, records={}, save=async()=>{}) {
 let epoch=0;
 const handlers=new Map(), toasts=[];
 const h=createHarness({JE:{
  pluginConfig:{BookmarksEnabled:true},userConfig:{bookmark:{bookmarks:records,extension:{retained:true}}},
  t:k=>k,toast:m=>toasts.push(m),escapeHtml:v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),
  saveUserSettings:save,session:{getEpoch:()=>epoch,isCurrent:e=>e===epoch,onUserChange:(key,fn)=>{handlers.set(key,fn);return ()=>handlers.delete(key);}},
  helpers:{isActiveTabContainer:()=>false},core:{api:{fetch:async()=>({Items:[]})}}
 },apiClient:{getItem:async(_user,id)=>({Id:id,Name:id,Type:'Movie'}),getImageUrl:()=>''}});
 installBookmarkPersistenceFixture(h, save);
 t.after(()=>h.close());h.load('enhanced/bookmarks/bookmarks.js');
 const load=(...names)=>names.forEach(name=>h.load('enhanced/bookmarks/bookmarks-library-'+name+'.js'));
 const change=()=>{epoch++;for(const fn of [...handlers.values()])fn();};
 return {...h,load,change,toasts};
}

test('queued replacement uses the latest successfully saved record',async t=>{
 let release;let calls=0;
 const h=setup(t,{a:{itemId:'old',timestamp:4,label:'before',custom:1}},async()=>{if(++calls===1)await new Promise(r=>release=r);});
 const selected=[{...h.JE.userConfig.bookmark.bookmarks.a,id:'a'}];
 const updating=h.JE.bookmarks.update('a',{timestamp:99,label:'after',custom:2});
 const replacing=h.JE.bookmarks.syncBookmarks(selected,{itemId:'new'},0,{replaceOriginals:true});
 await tick();release();assert.equal(await updating,true);const result=await replacing;assert.equal(result[0].custom,2);
 assert.equal(result[0].timestamp,99);assert.equal(result[0].label,'after');
 assert.equal(h.JE.userConfig.bookmark.bookmarks.a,undefined);
});
test('replacement lookup leaves no dialog after navigation',async t=>{
 let release;const h=setup(t);h.load('replacements');h.JE.core.api.fetch=()=>new Promise(r=>release=r);
 h.JE.internals.bookmarksLibrary.findAndOfferReplacement({details:{itemId:'old',tmdbId:'42',mediaType:'movie'},bookmarks:[]});await tick();
 h.document.dispatchEvent(new h.window.Event('viewshow'));release({Items:[{Id:'new',Name:'New',ProviderIds:{Tmdb:'42'}}]});await tick();
 assert.equal(h.document.querySelector('.je-bm-library-modal-overlay'),null);
});
test('queued cleanup retains a record retargeted after the missing-item check',async t=>{
 let releaseSave,releaseLookup;let calls=0;const lookup=new Promise(r=>releaseLookup=r);
 const h=setup(t,{a:{itemId:'missing',timestamp:4},b:{itemId:'',timestamp:1}},async()=>{if(++calls===1)await new Promise(r=>releaseSave=r);});
 h.window.ApiClient.getItem=async()=>{await lookup;throw Object.assign(new Error('gone'),{status:404});};
 const blocking=h.JE.bookmarks.update('b',{timestamp:2});await tick();
 const cleaning=h.JE.bookmarks.cleanupOrphaned();releaseLookup();
 // The missing response schedules deletion behind this update in the same client queue.
 const update=h.JE.bookmarks.update('a',{itemId:'exists'});await tick();releaseSave();
 await blocking;assert.equal(await update,true);const result=await cleaning;
 assert.equal(result.cleaned,0);assert.equal(h.JE.userConfig.bookmark.bookmarks.a.itemId,'exists');
});
test('initial card arrival applies the active search query',async t=>{
 let release;const h=setup(t,{a:{itemId:'a',timestamp:4,mediaType:'movie',name:'Alpha'}});
 h.load('render','items');h.JE.helpers.getItemCached=()=>new Promise(r=>release=r);
 const container=h.document.createElement('div');h.document.body.append(container);
 const pending=h.JE.internals.bookmarksLibrary.renderBookmarksLibrary(container);await tick();
 const input=container.querySelector('.je-bookmark-search');input.value='no-match';input.dispatchEvent(new h.window.Event('input'));
 release({Id:'a',Name:'Alpha'});await pending;
 assert.equal(container.querySelector('.je-bookmark-item'),null);
});

for (const change of ['delete','retarget']) {
 test(`replacement rejects a ${change} selection without resurrecting or copying it`, async t=>{
  let writes=0;
  const h=setup(t,{a:{itemId:'old',timestamp:4,label:'before'}},async()=>{writes++;});
  const selected=[{...h.JE.userConfig.bookmark.bookmarks.a,id:'a'}];
  if(change==='delete') await h.JE.bookmarks.delete('a'); else await h.JE.bookmarks.update('a',{itemId:'different'});
  const before=plain(h.JE.userConfig.bookmark.bookmarks);h.expectConsoleError(/Failed to sync bookmarks/);
  await assert.rejects(h.JE.bookmarks.syncBookmarks(selected,{itemId:'new'},0,{replaceOriginals:true}), /selection changed/i);
  assert.deepEqual(plain(h.JE.userConfig.bookmark.bookmarks),before); assert.equal(writes,1);
  assert.deepEqual(h.toasts,['bookmark_merge_failed'],'said, not only thrown');
 });
}
test('Migrate moves the bookmarks in the task of the press; the item\'s details are asked for before the one save',async t=>{
 let release;const saved=[];
 const h=setup(t,{a:{itemId:'old',timestamp:4}},async(_,doc)=>{saved.push(doc);}); h.load('replacements');
 h.JE.core.api.fetch=async()=>({Items:[{Id:'new',Name:'New',Type:'Movie',ProviderIds:{Tmdb:'42'}}]});
 h.JE.internals.bookmarksLibrary.findAndOfferReplacement({details:{itemId:'old',tmdbId:'42',mediaType:'movie'},bookmarks:[{...h.JE.userConfig.bookmark.bookmarks.a,id:'a'}]});
 const modal=h.document.querySelector('.je-bm-library-modal-overlay');assert.equal(modal.querySelector('.je-replacement-options').textContent,'…','there before the library has answered');await tick();
 // The migration looks the picked item up as a new bookmark's details are (upstream c82129f0).
 const ajax=h.window.ApiClient.ajax; h.window.ApiClient.ajax=request=>request.type==='GET'?new Promise(r=>release=r):ajax(request);
 modal.querySelector('.replacement-option').click();
 modal.querySelector('.je-bookmark-btn-submit').click();
 const records=()=>Object.values(h.JE.userConfig.bookmark.bookmarks).map(b=>[b.itemId,b.timestamp,b.tvdbId]);
 assert.equal(modal.isConnected,false);assert.deepEqual(plain(records()),[['new',4,null]]);await tick();assert.equal(saved.length,0);
 release({Items:[{Id:'new',Name:'New',Type:'Movie',ProviderIds:{Tvdb:'7'}}]}); await tick();
 assert.deepEqual(plain(records()),[['new',4,'7']]);assert.deepEqual(Object.values(saved[0].bookmarks).map(b=>[b.itemId,b.tmdbId,b.tvdbId,b.mediaType]),[['new','42','7','movie']]);
 assert.equal(saved.length,1);assert.deepEqual(h.toasts,['bookmark_migrated']);
});
test('a bookmark edit refused as a conflict restores the records and brings its dialog back, with what to do',async t=>{
 const at=timestamp=>({itemId:'movie',timestamp,name:'Movie',mediaType:'movie',syncedFrom:'old'});
 const h=setup(t,{a:at(5),b:at(10),c:{itemId:'other',timestamp:7,mediaType:'movie'}});h.load('styles','render','items','modals');
 const sent=[];h.window.ApiClient.ajax=async request=>{sent.push(request);throw {status:409};};
 const records=h.JE.userConfig.bookmark.bookmarks,errors=[];h.window.console.error=text=>errors.push(text);
 h.JE.internals.bookmarksLibrary.showOffsetAdjustmentModal({details:{itemId:'movie',name:'Movie'},bookmarks:['a','b'].map(id=>({...records[id],id}))});
 h.document.querySelector('#offset-adjustment-input').value='5';h.document.querySelector('.btnApplyOffset').click();await tick();
 assert.deepEqual(errors,['Failed to apply offset:']);assert.match(h.toasts.at(-1),/bookmark_changed_elsewhere/);
 assert.equal(sent.filter(request=>request.type==='POST').length,1);assert.equal(h.JE.userConfig.bookmarkRevision,'fixture:0');
 assert.deepEqual(Object.values(h.JE.userConfig.bookmark.bookmarks).map(b=>b.timestamp),[5,10,7]);
 assert.equal(h.document.querySelectorAll('[role="dialog"]').length,1);assert.equal(h.document.querySelector('#offset-adjustment-input').value,'5');
});
test('the offset window shows a title with a dollar sign as it is written',t=>{
 const names=['Million $"s',"Cash $' and $$"];
 for(const name of names){
  const h=setup(t,{a:{itemId:'movie',timestamp:5,name,mediaType:'movie',syncedFrom:'old'}});h.load('styles','render','items','modals');
  h.JE.t=key=>key==='bookmark_for_item'?'for {name}':key;
  const records=h.JE.userConfig.bookmark.bookmarks;
  h.JE.internals.bookmarksLibrary.showOffsetAdjustmentModal({details:{itemId:'movie',name},bookmarks:[{...records.a,id:'a'}]});
  assert.ok(h.document.querySelector('.je-modal-subtitle').textContent.endsWith(`for ${name}`),h.document.querySelector('.je-modal-subtitle').textContent);
 }
});
