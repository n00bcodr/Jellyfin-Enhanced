import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHarness} from '../../helpers/harness.mjs';
import {installJellyfinRouter} from '../../helpers/jellyfin-router.mjs';
import {rules,watchesEverything} from '../../helpers/css-rules.mjs';
const owned=JSON.parse(readFileSync('Jellyfin.Plugin.JellyfinEnhanced/js/component-scripts.json')).filter(p=>/^(enhanced\/hiddencontent\/|enhanced\/homeremoval\/)/.test(p));
// The server side. Every save reads the stored list before writing it: `serve` answers that read with the list this fake
// server holds (the page's list, then each list written and each Continue Watching / Next Up hide accepted) and hands
// every other request, the ones the tests watch, to `ajax`. A test that answers the reads itself passes `reads:true`.
function serve(held,ajax){
 return async r=>{
  if(r.type==='GET'&&r.url.includes('/hidden-content.json'))return structuredClone(held);
  const answer=await ajax(r),scoped=/\/(continue-watching|next-up)\/hide\/([^/?]+)/.exec(r.url);
  if(r.type==='POST'&&r.url.includes('/hidden-content.json'))held=JSON.parse(r.data);
  else if(scoped&&answer?.success===true)held={...held,items:{...held.items,[scoped[2]]:{...held.items[scoped[2]],itemId:scoped[2],hideScope:scoped[1].replace('-','')}}};
  return answer;
 };
}
function setup(t,{items={},settings={},ajax=async()=>({success:true}),reads=false,html='',globals={},onViewPage=()=>{}}={}){
 const frames=[];
 const h=createHarness({html,apiClient:{ajax:reads?ajax:serve(structuredClone({items,settings}),ajax),getDisplayPreferences:async()=>({CustomPrefs:{}})},globals:{CSS:{supports:()=>true,escape:text=>text},requestAnimationFrame:fn=>frames.push(fn),...globals},JE:{
  userConfig:{hiddenContent:{items,settings}},pluginConfig:{HiddenContentEnabled:true},currentSettings:{removeContinueWatchingEnabled:true},state:{removeContext:null},t:k=>k,
  helpers:{isAdmin:()=>false,addCSS:()=>{},debounce:fn=>fn,onViewPage,onBodyMutation:()=>{},onSidebarRebuilt:()=>{},isActiveTabContainer:()=>true,observeTabContainers:()=>{}},
  core:{api:{fetch:async()=>({Items:[]})},ui:{skeletonGridHtml:()=>''}}
 }});
 t.after(()=>h.close());h.load('core/session.js');
 for(const p of owned)h.load(p);
 h.JE.initializeHiddenContent();
 return {...h,api:h.JE.hiddenContent,internal:h.JE.internals.hiddenContent,frames(){while(frames.length)frames.shift()();}};
}
test('HC-R1-001 new-session hide must use the replacement ApiClient, never the prior server',async t=>{
 const oldWrites=[],newWrites=[];
 const h=setup(t,{ajax:async r=>{oldWrites.push(r);return {};}});
 h.window.ApiClient={...h.window.ApiClient,getCurrentUserId:()=> 'user-b',serverId:()=> 'server-b',getUrl:p=>'http://server-b'+p,ajax:serve({items:{b:{itemId:'b',name:'B private'}},settings:{}},async r=>{newWrites.push(r);return {};})};
 h.JE.session.checkNow('server-replaced');
 h.JE.userConfig={hiddenContent:{items:{b:{itemId:'b',name:'B private'}},settings:{}}};
 h.document.dispatchEvent(new h.window.Event('je:user-data-loaded'));
 h.api.hideItem({itemId:'c',name:'B new hide'});await h.api.flushPendingSave();
 assert.equal(oldWrites.length,0,'must not overwrite old server/user document with new account data');
 assert.equal(newWrites.length,1);
});
test('HC-R1-002 unchanged successful refresh must leave Undo applicable',async t=>{
 let server={items:{},settings:{}};
 const h=setup(t,{ajax:async r=>{if(r.type==='POST'){server=JSON.parse(r.data);return {};}return structuredClone(server);}});
 h.api.hideItem({itemId:'a',name:'A'});await h.api.flushPendingSave();
 assert.equal(await h.api.refresh(),true);
 h.document.querySelector('.je-undo-btn').click();await h.api.flushPendingSave();
 assert.equal(h.api.isHidden('a'),false,'unchanged item is still this hide operation');
 assert.deepEqual(server.items,{});
});
test('HC-R1-003 ordinary hide must retain the original hiddenAt',async t=>{
 const hiddenAt='2020-03-04T05:06:07.1234567+08:00';let saved;
 const h=setup(t,{items:{a:{itemId:'a',hideScope:'nextup',hiddenAt,FutureField:{ExactCase:1}}},ajax:async r=>{saved=JSON.parse(r.data);return {};}});
 h.api.hideItem({itemId:'a',name:'A',hideScope:'global'});await h.api.flushPendingSave();
 assert.equal(saved.items.a.hiddenAt,hiddenAt);
});
test('HC-R1-004 scoped hide choice must retain the other home scope',async t=>{
 const h=setup(t,{items:{a:{itemId:'a',hideScope:'continuewatching'}},settings:{showButtonLibrary:true},html:'<div class="section nextup"><h2>Next Up</h2><div class="card" data-id="a"><div class="cardBox"><span class="cardText">A</span></div></div></div>'});
 h.window.ApiClient.getItem=async()=>({Id:'a',Name:'A',Type:'Movie'});
 h.api.addLibraryHideButtons();h.document.querySelector('.je-hide-btn').click();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.document.querySelector('.je-hide-confirm-hide').textContent,'hidden_content_confirm_hide_nextup_only');
 h.document.querySelector('.je-hide-confirm-hide').click();
 assert.equal(h.document.querySelector('.card').classList.contains('je-hidden'),true);await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.api.isHiddenOnSurface('a','continuewatching'),true);
 assert.equal(h.api.isHiddenOnSurface('a','nextup'),true);
});
test('HC-R1-005 disabling filtering must invalidate queued direct-card hide frames',t=>{
 const h=setup(t,{items:{a:{itemId:'a'}},html:'<div class="section nextup"><div class="card" data-id="a"></div></div>'});
 h.api.filterNativeCards();h.api.updateSettings({enabled:false});h.frames();
 assert.equal(h.document.querySelector('.card').classList.contains('je-hidden'),false);
});

for(const change of ['client','token','base'])test(`HC-R1-001 unloaded ${change} replacement cannot save the previous policy`,t=>{
 const calls=[];const h=setup(t,{items:{a:{itemId:'a'}},ajax:async r=>{calls.push(r);return {};}});
 if(change==='client')h.window.ApiClient={...h.window.ApiClient};
 if(change==='token')h.window.ApiClient.accessToken=()=> 'replacement-token';
 if(change==='base')h.window.ApiClient.getUrl=p=>'http://jellyfin.test/other'+p;
 assert.throws(()=>h.api.hideItem({itemId:'b'}),/policy unavailable/);
 assert.throws(()=>h.api.updateSettings({enabled:false}),/policy unavailable/);
 assert.equal(calls.length,0);
});
test('HC-R1-001 sent and queued writes remain bound to their original owners',async t=>{
 let complete;const pending=new Promise(resolve=>{complete=resolve;});const oldWrites=[],newWrites=[];
 const h=setup(t,{ajax:async r=>{oldWrites.push(r);return pending;}});
 h.api.hideItem({itemId:'old'});const oldSave=h.api.flushPendingSave();await new Promise(r=>setImmediate(r));
 h.window.ApiClient={...h.window.ApiClient,getCurrentUserId:()=> 'user-b',serverId:()=> 'server-b',getUrl:p=>'http://server-b'+p,ajax:serve({items:{},settings:{}},async r=>{newWrites.push(r);return {};})};
 h.JE.session.checkNow('test');h.JE.userConfig={hiddenContent:{items:{},settings:{}}};h.document.dispatchEvent(new h.window.Event('je:user-data-loaded'));
 h.api.hideItem({itemId:'new'});const newSave=h.api.flushPendingSave();complete({});await Promise.all([oldSave,newSave]);
 assert.equal(oldWrites.length,1);assert.deepEqual(Object.keys(JSON.parse(oldWrites[0].data).items),['old']);
 assert.equal(newWrites.length,1);assert.deepEqual(Object.keys(JSON.parse(newWrites[0].data).items),['new']);
});
test('HC-R1-002 later identical hide still supersedes an earlier Undo',t=>{
 const h=setup(t),undo=[];h.internal.showUndoToast=(_name,_key,fn)=>undo.push(fn);
 h.api.hideItem({itemId:'a',name:'A'});h.api.hideItem({itemId:'a',name:'A'});undo[0]();
 assert.equal(h.api.isHidden('a'),true);
});
test('HC-R1-002 changed remote policy cannot revive an old Undo by reverting its contents',async t=>{
 let server={items:{},settings:{}};const undo=[];
 const h=setup(t,{reads:true,ajax:async r=>{if(r.type==='POST'){server=JSON.parse(r.data);return {};}return structuredClone(server);}});
 h.internal.showUndoToast=(_name,_key,fn)=>undo.push(fn);h.api.hideItem({itemId:'a',name:'A'});await h.api.flushPendingSave();
 const original=structuredClone(server);server.items.a.name='remote edit';await h.api.refresh();server=original;await h.api.refresh();undo[0]();
 assert.equal(h.api.isHidden('a'),true);
});
test('HC-R1-003/004 aliases retain earliest instant, both scopes and extensions; Undo restores the exact records',t=>{
 const dashed='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',compact=dashed.replaceAll('-','');
 const items={
  [dashed]:{itemId:dashed,hideScope:'continuewatching',hiddenAt:'2020-03-04T05:06:07.1234567+08:00',First:{ExactCase:1}},
  [compact]:{itemId:compact,hideScope:'nextup',hiddenAt:'2020-03-04T00:00:00.0000000Z',Second:'keep'}
 };
 const h=setup(t,{items});h.api.hideItem({itemId:compact,hideScope:'nextup'});
 const merged=h.internal.getHiddenData().items[compact];assert.equal(merged.hiddenAt,items[dashed].hiddenAt);
 assert.equal(merged.hideScope,'homesections');assert.equal(merged.First.ExactCase,1);assert.equal(merged.Second,'keep');
 h.document.querySelector('.je-undo-btn').click();assert.deepEqual(JSON.parse(JSON.stringify(h.internal.getHiddenData().items)),items);
});
for(const method of ['filterNativeCards','filterAllNativeCards'])for(const transition of ['disable','unhide','recycle'])test(`HC-R1-005 ${method} rejects stale visibility after ${transition}`,t=>{
 const h=setup(t,{items:{a:{itemId:'a'}},html:'<div class="section nextup"><div class="card" data-id="a"></div></div>'});
 h.internal[method]();
 if(transition==='disable')h.api.updateSettings({enabled:false});
 if(transition==='unhide')h.api.unhideItem('a');
 if(transition==='recycle'){h.document.querySelector('.card').dataset.id='b';h.internal.refreshNativeCardVisibility();}
 h.frames();assert.equal(h.document.querySelector('.card').classList.contains('je-hidden'),false);
});

const dashed='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',compact=dashed.replaceAll('-','');
for(const method of ['ordinary','scoped'])for(const [later,earlier] of [
 ['2020-01-01T00:00:00.1239999Z','2020-01-01T08:00:00.1230001+08:00'],
 ['1960-01-01T00:00:00.999999999Z','1960-01-01T00:00:00.999999998Z'],
 ['2020-01-01T00:00:00.123001Z','2020-01-01T00:00:00.123Z']
])test(`HC-R2-001 ${method} preserves full timestamp precision: ${earlier}`,t=>{
 const h=setup(t,{items:{[compact]:{itemId:compact,hiddenAt:later},[dashed]:{itemId:dashed,hiddenAt:earlier}}});
 if(method==='ordinary')h.api.hideItem({itemId:compact});else h.internal.markScopedHidden(compact);
 assert.equal(h.internal.getHiddenData().items[compact].hiddenAt,earlier);
});
for(const method of ['ordinary','scoped'])for(const empty of [false,true])test(`HC-R2-002 ${method} preserves alias metadata (empty=${empty})`,async t=>{
 const metadata={name:'Known title',type:'Episode',tmdbId:123,posterPath:'/poster',seriesId:'series',seriesName:'Known series',seasonNumber:0,episodeNumber:3};
 const primary=empty?{name:'',type:'',tmdbId:'',posterPath:'',seriesId:'',seriesName:'',seasonNumber:null,episodeNumber:null}:{};
 const items={[compact]:{itemId:compact,...primary},[dashed]:{itemId:dashed,...metadata,Extra:{Case:1}}};
 let saved;const h=setup(t,{items,ajax:async r=>{saved=JSON.parse(r.data);return {};}});
 if(method==='ordinary'){h.api.hideItem({itemId:compact,hideScope:'nextup'});await h.api.flushPendingSave();}
 else {h.internal.markScopedHidden(compact,'nextup');saved=h.internal.getHiddenData();}
 const result=saved.items[compact];for(const [key,value] of Object.entries(metadata))assert.equal(result[key],value,key);
 assert.equal(result.Extra.Case,1);
 if(method==='ordinary'){h.document.querySelector('.je-undo-btn').click();assert.deepEqual(JSON.parse(JSON.stringify(h.internal.getHiddenData().items)),items);}
});
test('HC-R2-002 explicit new metadata overrides alias fallback, including null episode values',t=>{
 const h=setup(t,{items:{[dashed]:{itemId:dashed,name:'Alias',seasonNumber:2},[compact]:{itemId:compact,name:'Primary',seasonNumber:1}}});
 h.api.hideItem({itemId:compact,name:'',seasonNumber:null});
 assert.equal(h.internal.getHiddenData().items[compact].name,'');assert.equal(h.internal.getHiddenData().items[compact].seasonNumber,null);
});
for(const transition of ['undo','settings-revert','reset'])test(`HC-R2-003 refresh rejects intervening ${transition}`,async t=>{
 let finish;const h=setup(t,{settings:{enabled:true},reads:true,ajax:r=>r.type==='GET'?new Promise(resolve=>finish=resolve):Promise.resolve({})});
 const refresh=h.api.refresh();await new Promise(r=>setImmediate(r));
 if(transition==='undo'){h.api.hideItem({itemId:'a'});h.document.querySelector('.je-undo-btn').click();}
 if(transition==='settings-revert'){h.api.updateSettings({enabled:false});h.api.updateSettings({enabled:true});}
 if(transition==='reset')h.internal.resetFromUserConfig();
 finish({items:{a:{itemId:'a',name:'Stale remote hide'}},settings:{}});
 assert.equal(await refresh,false);assert.equal(h.api.isHidden('a'),false);
});
test('HC-R2-003 refreshes run one at a time, so the newest read is the one that stays',async t=>{
 const pending=[];const h=setup(t,{reads:true,ajax:()=>new Promise(resolve=>pending.push(resolve))});
 const first=h.api.refresh(),second=h.api.refresh();await new Promise(r=>setImmediate(r));
 assert.equal(pending.length,1);
 pending[0]({items:{old:{itemId:'old'}},settings:{}});assert.equal(await first,true);await new Promise(r=>setImmediate(r));
 pending[1]({items:{new:{itemId:'new'}},settings:{}});assert.equal(await second,true);
 assert.equal(h.api.isHidden('new'),true);assert.equal(h.api.isHidden('old'),false);
});

for(const method of ['ordinary','scoped'])for(const [label,later,earlier] of [
 ['offset-rollover','2020-01-01T00:00:00.0000002Z','2019-12-31T19:00:00.0000001-05:00'],
 ['compact-offset','2020-01-01T00:00:00.0000002Z','2020-01-01T08:00:00.0000001+0800'],
 ['unequal-length','2020-01-01T00:00:00.10000001Z','2020-01-01T00:00:00.1Z'],
 ['pre-epoch-second','1969-12-31T23:59:59.9999999Z','1969-12-31T23:59:58.99999999Z'],
 ['lowercase-t','2020-01-01T00:00:00.1230002Z','2020-01-01t08:00:00.1230003+08:00'],
 ['no-offset','2020-01-01T00:00:00.1230002','2020-01-01T00:00:00.1230001']
])test(`HC-R3-001 timestamp ${method} ${label}`,async t=>{
 // lowercase-t deliberately supplies a LATER second alias: truncated fallback must not select it.
 const expected=label==='lowercase-t'?later:earlier;
 assert.ok(Number.isFinite(Date.parse(later))&&Number.isFinite(Date.parse(earlier)));
 let saved;const h=setup(t,{items:{[compact]:{itemId:compact,hiddenAt:later},[dashed]:{itemId:dashed,hiddenAt:earlier}},ajax:async r=>{saved=JSON.parse(r.data);return {};}});
 // A scoped hide is written by the server; the session's mirror of it is what a save no longer sends.
 if(method==='ordinary'){h.api.hideItem({itemId:compact});await h.api.flushPendingSave();}else {h.api.markScopedHidden(compact,'nextup');saved=h.internal.getHiddenData();}
 assert.equal(saved.items[compact].hiddenAt,expected);
});

const tick=()=>new Promise(resolve=>setImmediate(resolve));
for(const mode of ['no-edit','unhide','hide-undo','bootstrap','unhide-all','unrelated','settings','alias-undo'])test(`HC-R3-002 scoped acknowledgement respects ${mode}`,async t=>{
 let finish;const writes=[];const id=mode==='alias-undo'?compact:'a';
 const h=setup(t,{ajax:r=>r.url.includes('/next-up/hide/')?new Promise(resolve=>finish=resolve):Promise.resolve((writes.push(JSON.parse(r.data)),{}))});
 const pending=h.JE.internals.features.removeFromHomeSurface(id,'nextup');await tick();assert.ok(finish);
 if(mode==='unhide')h.api.unhideItem(id);
 if(mode==='hide-undo'||mode==='alias-undo'){h.api.hideItem({itemId:mode==='alias-undo'?dashed:id});h.document.querySelector('.je-undo-btn').click();}
 if(mode==='bootstrap'){h.JE.userConfig.hiddenContent={items:{},settings:{}};h.document.dispatchEvent(new h.window.Event('je:user-data-loaded'));}
 if(mode==='unhide-all')h.api.unhideAll();
 if(mode==='unrelated')h.api.hideItem({itemId:'b'});
 if(mode==='settings')h.api.updateSettings({filterSearch:true});
 const correcting=['unhide','hide-undo','alias-undo','unhide-all'].includes(mode);
 const correction=correcting?h.api.flushPendingSave():Promise.resolve();
 finish({success:true});assert.equal(await pending,true);await correction;
 const expected=['no-edit','unrelated','settings'].includes(mode);
 assert.equal(h.api.isHiddenOnSurface(id,'nextup'),expected);
 if(correcting)assert.deepEqual(writes.at(-1).items,{});
});
test('HC-R3-002 newer unhide cancels a scoped write still waiting for a prior save',async t=>{
 let finish;const urls=[];const h=setup(t,{ajax:r=>{urls.push(r.url);return urls.length===1?new Promise(resolve=>finish=resolve):Promise.resolve({success:true});}});
 h.api.hideItem({itemId:'b'});const saving=h.api.flushPendingSave();await tick();
 const pending=h.JE.internals.features.removeFromHomeSurface('a','nextup');h.api.unhideItem('a');
 finish({});await saving;assert.equal(await pending,false);assert.equal(urls.some(url=>url.includes('/next-up/hide/')),false);
});
test('HC-R3-002 sequential scoped actions on the same item still compose home scopes',async t=>{
 let finish;const urls=[];const h=setup(t,{ajax:r=>{urls.push(r.url);if(urls.length===1)return new Promise(resolve=>finish=resolve);return Promise.resolve({success:true});}});
 const first=h.JE.internals.features.removeFromHomeSurface('a','nextup');await tick();
 const second=h.JE.internals.features.removeFromHomeSurface('a','continuewatching');finish({success:true});
 assert.equal(await first,true);assert.equal(await second,true);assert.equal(urls.length,2);
 assert.equal(h.api.isHiddenOnSurface('a','nextup'),true);assert.equal(h.api.isHiddenOnSurface('a','continuewatching'),true);
});

for(const event of ['hashchange','popstate','viewhide'])test(`HC-R4B-001 same-account ${event} retains usable Undo`,async t=>{
 let saved;const h=setup(t,{ajax:async r=>{saved=JSON.parse(r.data);return {};}});
 // The hide is saved first: a hide undone before its save writes nothing.
 h.api.hideItem({itemId:'a'});await h.api.flushPendingSave();assert.ok(saved.items.a);assert.ok(h.document.querySelector('.je-undo-btn'));
 if(event==='viewhide')h.document.dispatchEvent(new h.window.Event(event));
 else {h.window.history.replaceState({},'', '#/details?id=another');h.window.dispatchEvent(new h.window.Event(event));}
 assert.ok(h.document.querySelector('.je-undo-btn'));h.document.querySelector('.je-undo-btn').click();await h.api.flushPendingSave();assert.deepEqual(saved.items,{});
});
// jellyfin-web dispatches a bubbling legacy `pagehide` on the view it leaves at every in-app navigation (window sees it with
// that view as its target). It is not the page going away: a save waiting to retry and Undo survive it; the document's own
// pagehide still cancels the retry.
test('in-app navigation (jellyfin-web\'s view pagehide) keeps a failed save\'s retry and Undo',async t=>{
 const timers=new Map();let next=0,posts=0;
 const h=setup(t,{ajax:async r=>{if(r.type!=='POST')return {};posts++;if(posts!==2)throw Object.assign(new Error('unavailable'),{status:503});return {};},
  globals:{setTimeout:(fn,delay)=>{const id=++next;timers.set(id,{fn,delay});return id;},clearTimeout:id=>timers.delete(id)}});
 h.window.console.warn=()=>{};
 const due=delay=>[...timers].find(([,timer])=>timer.delay===delay);
 const run=async delay=>{const [id,timer]=due(delay);timers.delete(id);await timer.fn();await tick();};
 h.api.hideItem({itemId:'a'});await run(0);assert.equal(posts,1,'the save failed');assert.ok(due(1000),'its retry waits 1 s');
 const view=h.document.body.appendChild(Object.assign(h.document.createElement('div'),{className:'page'}));
 view.dispatchEvent(new h.window.CustomEvent('pagehide',{bubbles:true}));
 assert.ok(h.document.querySelector('.je-undo-btn'),'Undo survives the view change');
 assert.ok(due(1000),'the retry survives the view change');await run(1000);assert.equal(posts,2,'the retry saved');
 await run(500);// a later change, not one of the same burst
 h.api.hideItem({itemId:'b'});await run(0);assert.equal(posts,3);assert.ok(due(1000));
 h.window.dispatchEvent(new h.window.PageTransitionEvent('pagehide',{persisted:false}));
 assert.equal(due(1000),undefined,'the document\'s own pagehide cancels the retry');
});
test('HC-R4B-001 identity change dismisses Undo synchronously',t=>{
 const h=setup(t);h.api.hideItem({itemId:'a'});
 h.window.ApiClient={...h.window.ApiClient,getCurrentUserId:()=> 'user-b'};h.JE.session.checkNow('test');
 assert.equal(h.document.querySelector('.je-undo-btn'),null);
});
test('HC-R4B-001 replacement and expiry release toast timers and callbacks',t=>{
 const timers=new Map();let next=0;
 const h=setup(t,{globals:{setTimeout:(fn,delay)=>{const id=++next;timers.set(id,{fn,delay});return id;},clearTimeout:id=>timers.delete(id)}});
 h.api.hideItem({itemId:'a'});h.api.hideItem({itemId:'b'});
 assert.equal(h.document.querySelectorAll('.je-undo-toast').length,1);
 assert.ok(h.document.querySelector('[aria-live="polite"] > .je-undo-toast'),'a screen reader hears that the title is hidden');
 assert.equal([...timers.values()].filter(t=>t.delay===8000).length,1);
 const expiry=[...timers.values()].find(t=>t.delay===8000);expiry.fn();
 const fade=[...timers.values()].find(t=>t.delay===300);fade.fn();assert.equal(h.document.querySelector('.je-undo-toast'),null);
});
for(const firstKind of ['scoped','document'])for(const change of ['user','server'])test(`HC-R4B-002 pending ${firstKind} write does not block new ${change} document`,async t=>{
 let finish;const oldWrites=[],newWrites=[];
 const h=setup(t,{ajax:r=>{oldWrites.push(r);return new Promise(resolve=>finish=resolve);}});
 let first;if(firstKind==='scoped')first=h.JE.internals.features.removeFromHomeSurface('a','nextup');else {h.api.hideItem({itemId:'a'});first=h.api.flushPendingSave();}
 await tick();assert.equal(oldWrites.length,1);
 const oldApi=h.window.ApiClient;
 h.window.ApiClient={...oldApi,getCurrentUserId:()=>change==='user'?'user-b':oldApi.getCurrentUserId(),getUrl:p=>change==='server'?'http://server-b'+p:oldApi.getUrl(p),ajax:serve({items:{},settings:{}},async r=>{newWrites.push(r);return {};})};
 h.JE.session.checkNow('test');h.JE.userConfig={hiddenContent:{items:{},settings:{}}};h.document.dispatchEvent(new h.window.Event('je:user-data-loaded'));
 h.api.hideItem({itemId:'b'});const second=h.api.flushPendingSave();await tick();
 try {assert.equal(newWrites.length,1,'new destination must send before old response settles');assert.deepEqual(Object.keys(JSON.parse(newWrites[0].data).items),['b']);}
 finally {finish({success:true});await Promise.all([first,second]);}
 assert.deepEqual(Object.keys(h.internal.getHiddenData().items),['b']);
});
test('HC-R4B-002 returning to the same document retains its pending write barrier',async t=>{
 let finish;const writes=[];const h=setup(t,{ajax:r=>{writes.push(r);return new Promise(resolve=>finish=resolve);}});
 const original=h.window.ApiClient;h.api.hideItem({itemId:'old-a'});const first=h.api.flushPendingSave();await tick();
 h.window.ApiClient={...original,getCurrentUserId:()=> 'user-b',ajax:serve({items:{},settings:{}},async()=>({}))};h.JE.session.checkNow('b');
 h.JE.userConfig={hiddenContent:{items:{},settings:{}}};h.document.dispatchEvent(new h.window.Event('je:user-data-loaded'));
 h.api.hideItem({itemId:'b'});const b=h.api.flushPendingSave();await tick();
 h.window.ApiClient={...original,ajax:serve({items:{},settings:{}},async r=>{writes.push(r);return {};})};h.JE.session.checkNow('a-again');
 h.JE.userConfig={hiddenContent:{items:{},settings:{}}};h.document.dispatchEvent(new h.window.Event('je:user-data-loaded'));
 h.api.hideItem({itemId:'new-a'});const second=h.api.flushPendingSave();await tick();assert.equal(writes.length,1);
 finish({});await Promise.all([first,b,second]);assert.equal(writes.length,2);assert.deepEqual(Object.keys(JSON.parse(writes[1].data).items),['new-a']);
});

for(const method of ['ordinary','scoped'])for(const [label,early,late] of [
 ['mixed-later-minute','2020-01-01T00:00:00.1230002Z','Jan 1 2020 00:0:00.1230003 GMT'],
 ['mixed-later-second','2020-01-01T00:00:00.1230002Z','Jan 1 2020 00:00:0.1230003 GMT'],
 ['single-minute','Jan 1 2020 00:0:00.1230001 GMT','2020-01-01T00:00:00.1230002Z'],
 ['single-second','Jan 1 2020 00:00:0.1230001 GMT','2020-01-01T00:00:00.1230002Z'],
 ['single-all','Jan 1 2020 0:0:0.1230001 GMT','Jan 1 2020 0:0:0.1230002 GMT'],
 ['comment-clock','(01:02:03.9999999) Jan 1 2020 00:00:00.1230001 GMT','2020-01-01T00:00:00.1230002Z'],
 ['rfc-clock','Wed, 01 Jan 2020 00:00:00.1230001 GMT','2020-01-01T00:00:00.1230002Z'],
 ['single-hour','Jan 1 2020 0:00:00.1230001 GMT','2020-01-01T00:00:00.1230002Z'],
 ['pre-epoch','Dec 31 1969 23:59:59.1230001 GMT','1969-12-31T23:59:59.1230002Z']
])test(`HC-R4-001 timestamp ${method} ${label}`,async t=>{
 assert.equal(Date.parse(early),Date.parse(late));assert.ok(Number.isFinite(Date.parse(early)));
 let saved;const h=setup(t,{items:{[compact]:{itemId:compact,hiddenAt:late,hideScope:'nextup'},[dashed]:{itemId:dashed,hiddenAt:early,hideScope:'nextup'}},ajax:async r=>{saved=JSON.parse(r.data);return {};}});
 if(method==='ordinary'){h.api.hideItem({itemId:compact});await h.api.flushPendingSave();}else {h.api.markScopedHidden(compact,'continuewatching');saved=h.internal.getHiddenData();}
 assert.equal(saved.items[compact].hiddenAt,early);
});

for(const method of ['ordinary','scoped'])for(const [label,early,late] of [
 ['nested-comment','(outer (clock 1:2:3.9999999)) Jan 1 2020 0:0:0.1230001 GMT','2020-01-01T00:00:00.1230002Z'],
 ['date-dots','2020.01.01 0:0:0.1230001 GMT','2020-01-01T00:00:00.1230002Z'],
 ['fraction-comment','(0.0000001) Jan 1 2020 0:0:0.1230001 GMT','2020-01-01T00:00:00.1230002Z'],
 ['maximum-date','+275760-09-13T00:00:00.0000001Z','+275760-09-13T00:00:00.0000002Z'],
 ['minimum-date','-271821-04-20T00:00:00.0000001Z','-271821-04-20T00:00:00.0000002Z']
])test(`HC-R4-001 ${method} identifies effective fraction in ${label}`,t=>{
 assert.ok(Number.isFinite(Date.parse(early)));assert.equal(Date.parse(early),Date.parse(late));
 const h=setup(t,{items:{[compact]:{itemId:compact,hiddenAt:late},[dashed]:{itemId:dashed,hiddenAt:early}}});
 if(method==='ordinary')h.api.hideItem({itemId:compact});else h.api.markScopedHidden(compact,'nextup');
 assert.equal(h.internal.getHiddenData().items[compact].hiddenAt,early);
});
// Jellyfin 12.4 answers a hash navigation (address bar, Back, a #/ link) inside its own popstate listener, which runs before
// JE's: it shows "Page not found" and JE shows Hidden Content over it at once. Only then do JE's popstate and hashchange
// listeners hear that same navigation (lab trace on 1a68c68a). What the page drew for the visit must stay usable.
// Chromium calls the window's own popstate/hashchange listeners in the order they were added, capture or not; jsdom (like
// Firefox) calls capture ones first, where the page's capture-phase intercept stops the event. Both probed in the lab.
const chromiumWindowOrder={
 addEventListener(type,listener,options){const capture=type==='popstate'||type==='hashchange'?{capture:false}:{};this.EventTarget.prototype.addEventListener.call(this,type,listener,typeof options==='object'?{...options,...capture}:capture.capture===false?false:options);},
 removeEventListener(type,listener,options){this.EventTarget.prototype.removeEventListener.call(this,type,listener,type==='popstate'||type==='hashchange'?false:options);},
};
test('after a hash visit the router answered first, the admin user filter appears and switches users',async t=>{
 const h=setup(t,{globals:chromiumWindowOrder,ajax:async r=>r.url.includes('/admin/hidden-content-users')?{users:[{userId:'b',userName:'Bob',count:1}]}
  :r.url.includes('/admin/hidden-content/b')?{hiddenContent:{items:{x:{itemId:'x',name:'Bob secret',type:'Movie'}},settings:{}}}:{success:true}});
 h.JE.helpers.isAdmin=()=>true;
 const router=installJellyfinRouter(h);h.JE.initializeHiddenContentPage();
 const oldURL=h.window.location.href;
 await router.push('#/hidden-content');
 h.window.dispatchEvent(new h.window.PopStateEvent('popstate',{state:null}));
 h.window.dispatchEvent(new h.window.HashChangeEvent('hashchange',{oldURL,newURL:h.window.location.href}));
 await tick();
 const filter=h.document.querySelector('.je-hidden-admin-user-filter');
 assert.ok(filter,'the user filter is drawn');
 filter.value='b';filter.dispatchEvent(new h.window.Event('change'));
 await new Promise(resolve=>h.window.setTimeout(resolve,0));await tick();
 assert.match(h.document.getElementById('je-hidden-content-container').textContent,/Bob secret/);
});
test('in-app navigation to Hidden Content keeps it over the router\'s Page not found page by hash or router, and leaving still hides it',async t=>{
 const h=setup(t);const router=installJellyfinRouter(h);h.JE.initializeHiddenContentPage();
 await router.go('#/hidden-content');assert.deepEqual(router.seen(),{visible:['je-hidden-content-page'],title:'hidden_content_manage_title'});
 await router.go('#/home');assert.deepEqual(router.seen(),{visible:['indexPage'],title:'Home'});
 await router.push('#/hidden-content');assert.deepEqual(router.seen(),{visible:['je-hidden-content-page'],title:'hidden_content_manage_title'});
 await router.push('#/home');assert.deepEqual(router.seen(),{visible:['indexPage'],title:'Home'});
});
for(const mode of ['HiddenContentUseNativeTab','HiddenContentUseCustomTabs','HiddenContentUsePluginPages'])test(`Manage Hidden Content opens the management panel when the page is placed with ${mode}`,async t=>{
 // With Plugin Pages the page's own sidebar entry exists; the JE page then never shows itself.
 const h=setup(t,{html:'<div class="mainDrawer-scrollContainer"><a is="emby-linkbutton" data-itemid="Jellyfin.Plugin.JellyfinEnhanced.HiddenContentPage"></a></div>'});
 h.JE.pluginConfig[mode]=true;h.JE.initializeHiddenContentPage();
 h.load('enhanced/settingspanel/ui-panel-hidden-content.js');
 const button=h.document.createElement('button');button.id='manageHiddenContentBtn';h.document.body.append(button);
 let closed=0;h.JE.internals.enhancedUi.wireHiddenContentListeners({closePanel:()=>closed++,resetAutoCloseTimer:()=>{}});
 button.click();
 assert.equal(closed,1);
 assert.ok(h.document.querySelector('.je-hidden-management-overlay'),'the management panel opened');
 assert.equal(h.document.getElementById('je-hidden-content-page'),null);
});
// #1096. jellyfin-web 12's "Recently Added in <library>" home rows, as the lab's home screen renders them (trimmed).
const latestRow=(title,ids)=>`<div class="verticalSection emby-scroller-container"><div class="sectionTitleContainer sectionTitleContainer-cards padded-left"><a is="emby-linkbutton" href="#/list?parentId=lib" class="more button-flat button-flat-mini sectionTitleTextButton emby-button"><h2 class="sectionTitle sectionTitle-cards">${title}</h2></a></div><div is="emby-scroller" class="padded-top-focusscale padded-bottom-focusscale emby-scroller"><div is="emby-itemscontainer" class="itemsContainer scrollSlider focuscontainer-x animatedScrollX">${ids.map(id=>`<div data-id="${id}" data-type="Movie" data-context="home" class="card overflowPortraitCard card-hoverable card-withuserdata"><div class="cardBox cardBox-bottompadded"><div class="cardText cardText-first"><bdi>${id}</bdi></div></div></div>`).join('')}</div></div></div>`;
test('#1096 hiding the last visible card of a home row hides the row heading too, and unhiding brings it back',async t=>{
 const h=setup(t,{items:{a:{itemId:'a',name:'A'}},html:`<div class="homeSectionsContainer"><div class="section6">${latestRow('Recently Added in Anime',['a','b'])}${latestRow('Recently Added in Movies',['c','d'])}</div></div>`});
 h.JE.helpers.addCSS=(id,css)=>{const style=h.document.createElement('style');style.id=id;style.textContent=css;h.document.head.append(style);};
 h.internal.injectCSS();
 const shown=title=>{for(let el=[...h.document.querySelectorAll('.sectionTitle')].find(e=>e.textContent===title);el;el=el.parentElement)if(h.window.getComputedStyle(el).display==='none')return false;return true;};
 h.api.hideItem({itemId:'b',name:'B'});h.frames();
 assert.equal(shown('Recently Added in Anime'),false,'every card of the row is hidden, so its heading must go too');
 assert.equal(shown('Recently Added in Movies'),true,'a row with visible cards keeps its heading');
 h.api.unhideItem('b');h.frames();
 assert.equal(shown('Recently Added in Anime'),true,'unhiding a card brings its row back');
 await h.api.flushPendingSave();
});
// Upstream e16cc10b's test of the same rule: the row follows filtering turned off and on again, and a card restored
// to view brings its row back.
test('#1096 a home row whose every card is hidden follows filtering off and on, and comes back when one card is shown again',t=>{
 const h=setup(t,{items:{a:{itemId:'a'},b:{itemId:'b'},c:{itemId:'c'}},html:`<div class="homeSectionsContainer"><div class="section6">${latestRow('Recently Added in Anime',['a','b'])}${latestRow('Recently Added in Movies',['c','d'])}</div></div>`});
 h.JE.helpers.addCSS=(id,css)=>{const style=h.document.createElement('style');style.id=id;style.textContent=css;h.document.head.append(style);};
 h.internal.injectCSS();
 const shown=title=>{for(let el=[...h.document.querySelectorAll('.sectionTitle')].find(e=>e.textContent===title);el;el=el.parentElement)if(h.window.getComputedStyle(el).display==='none')return false;return true;};
 h.api.filterNativeCards();h.frames();
 assert.equal(shown('Recently Added in Anime'),false,'every card of the row is hidden, so its heading must go too');
 assert.equal(shown('Recently Added in Movies'),true,'a row with a visible card keeps its heading');
 h.internal.getHiddenData().settings.enabled=false;h.internal.refreshNativeCardVisibility();h.frames();
 assert.equal(shown('Recently Added in Anime'),true,'turning filtering off brings the row back');
 h.internal.getHiddenData().settings.enabled=true;h.internal.refreshNativeCardVisibility();h.frames();
 assert.equal(shown('Recently Added in Anime'),false,'and turning it on hides the row again');
 h.internal.restoreNativeCardsForIds(new Set(['b']));
 assert.equal(shown('Recently Added in Anime'),true,'showing one card again brings its row back');
});
// The rule for such rows needs a :not() inside a :has(). With one on the page Chromium checks every :has() again for each element that comes or
// goes, and styles all the tags of a poster again when its image arrives: so it is not there before there is a hidden card.
test('the style rule for rows of hidden cards comes with the first hidden card, once, however the card was hidden',t=>{
 const rowRules=h=>[...h.document.querySelectorAll('style')].flatMap(style=>rules(style.textContent)).filter(([,list])=>watchesEverything(list).length);
 const home={html:`<div class="homeSectionsContainer"><div class="section6">${latestRow('Recently Added in Anime',['a','b'])}${latestRow('Recently Added in Movies',['c','d'])}</div></div>`};
 const open=options=>{const h=setup(t,{...home,...options});h.api.filterNativeCards();h.frames();return h;};
 const h=open({items:{z:{itemId:'z'}}});
 assert.deepEqual(rowRules(h),[],'nothing on this page is hidden');
 h.api.hideItem({itemId:'a',name:'A'});h.frames();
 assert.equal(rowRules(h).length,1,'hidden by its button or menu');
 h.api.hideItem({itemId:'b',name:'B'});h.frames();
 assert.equal(rowRules(h).length,1,'and not once more for the next card');
 assert.equal(rowRules(open({items:{c:{itemId:'c'}}})).length,1,'hidden as it came');
});
test('the style rule for rows of hidden cards goes with the last hidden card: shown again, Hidden Content switched off, another user',t=>{
 const rowRules=h=>[...h.document.querySelectorAll('style')].flatMap(style=>rules(style.textContent)).filter(([,list])=>watchesEverything(list).length).length;
 const open=()=>{const h=setup(t,{items:{a:{itemId:'a'},b:{itemId:'b'}},html:`<div class="homeSectionsContainer"><div class="section6">${latestRow('Recently Added in Anime',['a','b'])}</div></div>`});h.api.filterNativeCards();h.frames();assert.equal(rowRules(h),1);return h;};
 const shown=open();
 shown.api.unhideItem('a');shown.frames();
 assert.equal(rowRules(shown),1,'one card is hidden still');
 shown.api.unhideItem('b');shown.frames();
 assert.equal(rowRules(shown),0,'the last one is back');
 shown.api.hideItem({itemId:'a',name:'A'});shown.frames();
 assert.equal(rowRules(shown),1,'and hidden once more');
 const off=open();
 off.internal.getHiddenData().settings.enabled=false;off.internal.refreshNativeCardVisibility();off.frames();
 assert.equal(rowRules(off),0,'switched off');
 const other=open();
 other.window.ApiClient={...other.window.ApiClient,getCurrentUserId:()=>'user-b'};
 other.JE.session.checkNow('user-switched');
 assert.equal(rowRules(other),0,'another user');
});
// Jellyfin takes a page away with its cards, and a row when it draws it again: nothing shows those cards again first.
test('the style rule for rows of hidden cards goes with the page or the row they were on',async t=>{
 const rowRules=h=>[...h.document.querySelectorAll('style')].flatMap(style=>rules(style.textContent)).filter(([,list])=>watchesEverything(list).length).length;
 const row=`<div class="homeSectionsContainer"><div class="section6">${latestRow('Recently Added in Anime',['a','b'])}</div></div>`;
 const open=options=>{const looks=new Set(),h=setup(t,{html:row,onViewPage:look=>{looks.add(look);return()=>looks.delete(look);},...options});
  return {...h,watching:()=>looks.size,leave(){h.document.querySelector('.homeSectionsContainer').remove();for(const look of [...looks])look();},look(){for(const look of [...looks])look();}};};
 const left=open({items:{a:{itemId:'a'}}});left.api.filterNativeCards();left.frames();
 assert.equal(rowRules(left),1);
 left.leave();
 assert.equal(rowRules(left),0,'on to a page where nothing is hidden');
 assert.equal(left.watching(),1,'and with nothing to look after, only the filter itself looks at the pages');
 left.document.body.insertAdjacentHTML('beforeend',row);left.api.filterNativeCards();left.frames();
 assert.deepEqual([rowRules(left),left.watching()],[1,2],'back on the first page');
 left.look();
 assert.deepEqual([rowRules(left),left.watching()],[1,2],'which is shown with its hidden card');
 // Details and list pages, and every page of the TV layout, stay in the document when they are left (jellyfin-web's viewContainer).
 const kept=open({items:{a:{itemId:'a'}},html:`<div class="mainAnimatedPages"><div class="page mainAnimatedPage">${row}</div></div>`});kept.api.filterNativeCards();kept.frames();
 const page=kept.document.querySelector('.mainAnimatedPage');
 assert.equal(rowRules(kept),1);
 page.classList.add('hide');kept.document.querySelector('.mainAnimatedPages').insertAdjacentHTML('beforeend','<div class="page mainAnimatedPage"><div class="card" data-id="d"></div></div>');kept.look();
 assert.equal(rowRules(kept),0,'the page that is seen has nothing hidden');
 page.nextElementSibling.classList.add('hide');page.classList.remove('hide');kept.look();
 assert.equal(rowRules(kept),1,'Back shows the first page as it was, without hiding its cards anew');
 page.remove();kept.look();
 assert.deepEqual([rowRules(kept),kept.watching()],[0,1],'and its place was needed: nothing is left to look after');
 const again=open({items:{a:{itemId:'a'}}});again.api.filterNativeCards();again.frames();
 again.document.querySelector('.section6').innerHTML=latestRow('Recently Added in Anime',['b','c']);again.api.filterNativeCards();again.frames();
 assert.equal(rowRules(again),0,'the row came again without the hidden title');
 const off=open({html:row,settings:{enabled:false}});
 await off.JE.internals.features.removeFromHomeSurface('a','continuewatching',off.document.querySelector('.card[data-id="a"]'));
 assert.equal(rowRules(off),1,'taken off Continue Watching, with Hidden Content off');
 off.leave();
 assert.equal(rowRules(off),0,'and that page left');
 const list=open({items:{a:{itemId:'a'}},html:'<div class="listItem" data-id="a"></div>'});list.api.filterNativeCards();list.frames();
 assert.ok(list.document.querySelector('.listItem').classList.contains('je-hidden'));
 assert.equal(rowRules(list),0,'an episode in a list stands in no row of cards');
});
test('a finger on the corner of a card opens the title, not "Hide this?" from a button that is not shown',t=>{
 const h=setup(t,{settings:{showButtonLibrary:true},html:'<div class="card" data-id="a"><div class="cardBox"><button class="cardImageContainer"></button><span class="cardText">A</span></div></div>'});
 h.window.matchMedia=query=>({matches:query==='(hover: none)',addEventListener(){},removeEventListener(){}});
 let opened=0;h.document.querySelector('.cardImageContainer').onclick=()=>{opened++;};
 h.api.addLibraryHideButtons();const button=h.document.querySelector('.je-hide-btn');
 const tap=opacity=>{button.style.opacity=opacity;button.dispatchEvent(new h.window.MouseEvent('click',{bubbles:true,cancelable:true,detail:1}));};
 tap('0.04');assert.equal(opened,1);assert.equal(h.document.querySelector('.je-hide-confirm-hide'),null);
 tap('1');assert.equal(opened,1);assert.ok(h.document.querySelector('.je-hide-confirm-hide'),'once it is shown it works');
});
