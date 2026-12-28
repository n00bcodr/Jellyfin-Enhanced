import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHarness,deferred} from '../../helpers/harness.mjs';
import {advance,settle,until} from '../../helpers/runtime/clock.mjs';
const entries=JSON.parse(readFileSync(new URL('../../../../Jellyfin.Plugin.JellyfinEnhanced/js/component-scripts.json',import.meta.url)));
const owned=entries.filter(p=>typeof p==='string' && /^(enhanced\/hiddencontent\/|enhanced\/homeremoval\/)/.test(p));
const tick=()=>new Promise(resolve=>setImmediate(resolve));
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
function setup(t,{items={},settings={},ajax=async()=>({success:true}),reads=false,html=''}={}){
 let epoch=0,uid='user-a'; const resets=new Map(),frames=[];
 const h=createHarness({html,apiClient:{ajax:reads?ajax:serve(structuredClone({items,settings}),ajax),getCurrentUserId:()=>uid,getDisplayPreferences:async()=>({CustomPrefs:{}})},globals:{CSS:{supports:()=>true,escape:text=>text},requestAnimationFrame:fn=>frames.push(fn)},JE:{
  userConfig:{hiddenContent:{items,settings}},pluginConfig:{HiddenContentEnabled:true},currentSettings:{removeContinueWatchingEnabled:true},state:{removeContext:null},
  session:{getEpoch:()=>epoch,isCurrent:e=>e===epoch,onUserChange:(name,fn)=>{resets.set(name,fn);return ()=>resets.delete(name);},userScopedKey:key=>key+':'+uid},
  t:key=>key,escapeHtml:text=>text,toast:()=>{},helpers:{isAdmin:()=>true,addCSS:()=>{},debounce:fn=>fn,onViewPage:()=>{},onBodyMutation:()=>{},onSidebarRebuilt:()=>{},isActiveTabContainer:()=>true,observeTabContainers:()=>{}},
  core:{api:{fetch:async()=>({Items:[]})},ui:{skeletonGridHtml:()=>'<span>Loading</span>'}}
 }});
 t.after(()=>h.close());for(const path of owned)h.load(path);
 h.JE.initializeHiddenContent();
 return {...h,api:h.JE.internals.hiddenContent,page:h.JE.internals.hiddenContentPage,home:h.JE.internals.features,
  frames(){while(frames.length)frames.shift()();},
  switchUser(){epoch++;for(const fn of resets.values())fn();uid='user-b';h.JE.userConfig={hiddenContent:{items:{},settings:{}}};},
  ready(){h.document.dispatchEvent(new h.window.Event('je:user-data-loaded'));},
 };
}
test('all 19 shipped entries install in production order and duplicate loads keep one data/page owner',t=>{
 const h=setup(t,{items:{a:{itemId:'a'}}});assert.equal(owned.length,19);
 const data=h.api.getHiddenData(),state=h.page.state;
 for(const path of owned)h.load(path);
 assert.equal(h.api.getHiddenData(),data);assert.equal(h.page.state,state);assert.equal(h.api.getHiddenCount(),1);
});
test('malformed refresh never replaces existing policy or future fields',async t=>{
 const h=setup(t,{items:{a:{itemId:'a',future:{value:2}}},reads:true,ajax:async()=>({items:[]})});
 assert.equal(await h.api.refresh(),false);assert.equal(h.api.isHidden('a'),true);assert.equal(h.api.getHiddenData().items.a.future.value,2);
});
test('invalid bootstrap policy blocks writes until a validated reload',async t=>{
 const h=setup(t);h.JE.userConfig.hiddenContent={items:{a:null}};h.api.resetFromUserConfig();
 assert.equal(h.api.isLoadOk(),false);assert.throws(()=>h.api.hideItem({itemId:'b'}),/unavailable/);
 assert.throws(()=>h.api.updateSettings({enabled:false}),/unavailable/);assert.throws(()=>h.api.unhideAll(),/unavailable/);
});
test('a hidden list that failed to load is unknown: edits are refused and nothing is written over the stored list',async t=>{
 const writes=[];const h=setup(t,{ajax:async request=>{writes.push(request);return {};}});
 h.JE.userConfig.hiddenContent=null;h.ready();
 assert.equal(h.api.isLoadOk(),false);
 assert.throws(()=>h.api.hideItem({itemId:'b',name:'B'}),/unavailable/);
 assert.throws(()=>h.api.updateSettings({enabled:false}),/unavailable/);
 await h.api.flushPendingSave();assert.deepEqual(writes,[]);
});
test('a save writes this session\'s changes onto the stored list as it is now, not over it with the copy loaded with the page',async t=>{
 // Loaded with a Continue Watching hide and a global hide. Since then another device hid `a`, an administrator
 // unhid `x`, playback made the server drop the Continue Watching hide, and a switch changed elsewhere.
 let server={Items:{a:{ItemId:'a',Name:'A'}},Settings:{FilterSearch:true}};const posts=[];
 const h=setup(t,{items:{cw:{itemId:'cw',hideScope:'continuewatching'},x:{itemId:'x'}},reads:true,ajax:async r=>{if(r.type==='POST'){posts.push(JSON.parse(r.data));server=posts.at(-1);return {success:true};}return structuredClone(server);}});
 h.api.hideItem({itemId:'b',name:'B'});h.api.updateSettings({filterCalendar:false});await h.api.flushPendingSave();
 assert.equal(posts.length,1);
 assert.deepEqual(Object.keys(posts[0].items).sort(),['a','b']);
 assert.equal(posts[0].settings.filterSearch,true);assert.equal(posts[0].settings.filterCalendar,false);
 assert.equal(h.api.isHidden('a'),true);assert.equal(h.api.isHidden('x'),false);assert.equal(h.api.isHiddenOnSurface('cw','continuewatching'),false);
});
test('Pascal document fields decode without altering extension data or map keys',async t=>{
 const h=setup(t,{reads:true,ajax:async()=>({Items:{'AA-BB':{ItemId:'AA-BB',Name:'Title',FutureField:{ExactCase:1}}},Settings:{FilterSearch:true,FutureSetting:'keep'},FutureDocument:{ExactCase:2}})});
 assert.equal(await h.api.refresh(),true);assert.equal(h.api.isHidden('aabb'),true);
 const data=h.api.getHiddenData();assert.equal(data.items['AA-BB'].FutureField.ExactCase,1);assert.equal(data.FutureDocument.ExactCase,2);assert.equal(data.settings.FutureSetting,'keep');assert.equal(h.api.getSettings().filterSearch,true);
});
test('scoped merge preserves extension metadata and earliest timestamp across GUID keys',t=>{
 const id='123456781234123412341234567890ab',dashed='12345678-1234-1234-1234-1234567890ab';
 const h=setup(t,{items:{[id]:{itemId:id,hideScope:'nextup',hiddenAt:'2020',future:1},[dashed]:{itemId:dashed,hideScope:'continuewatching',hiddenAt:'2019',extra:2}}});
 h.api.markScopedHidden(id,'nextup');const item=h.api.getHiddenData().items[id];assert.equal(item.hideScope,'homesections');assert.equal(item.hiddenAt,'2019');assert.equal(item.future,1);assert.equal(item.extra,2);assert.equal(Object.keys(h.api.getHiddenData().items).length,1);
});
test('calendar title fallback excludes home-only hides',t=>{
 const h=setup(t,{items:{x:{itemId:'x',name:'Only Next Up',hideScope:'nextup'}}});assert.equal(h.api.filterCalendarEvents([{title:'Only Next Up'}]).length,1);
});
test('refresh started before a local mutation cannot erase the newer intent',async t=>{
 const pending=deferred();const h=setup(t,{reads:true,ajax:()=>pending.promise});
 const refresh=h.api.refresh();await new Promise(r=>setImmediate(r));h.api.hideItem({itemId:'new'});pending.resolve({items:{},settings:{}});
 assert.equal(await refresh,false);assert.equal(h.api.isHidden('new'),true);
});
test('queued animation frame cannot hide new account cards',t=>{
 const h=setup(t,{items:{a:{itemId:'a'}},html:'<div class="card" data-id="a"></div>'});h.api.filterNativeCards();h.switchUser();h.frames();assert.equal(h.document.querySelectorAll('.je-hidden').length,0);
});
test('stale hide confirmation and undo cannot mutate next account',t=>{
 const h=setup(t);h.api.confirmAndHide({itemId:'a',name:'Secret'});const confirm=h.document.querySelector('.je-hide-confirm-hide');
 h.switchUser();h.ready();confirm.click();assert.equal(h.api.getHiddenCount(),0);assert.equal(h.document.querySelector('.je-hide-confirm-overlay'),null);
 h.api.hideItem({itemId:'b'});const undo=h.document.querySelector('.je-undo-btn');h.switchUser();h.ready();undo.click();assert.equal(h.api.getHiddenCount(),0);
});
test('Unhide all asks in a window of JE, which TV apps show too; only a yes empties the list, and the question leaves with its user',async t=>{
 const h=setup(t,{items:{a:{itemId:'a',name:'One'},b:{itemId:'b',name:'Two'}}});h.window.confirm=()=>assert.fail('the browser\'s own question never appears in many TV apps');
 const question=()=>h.document.querySelector('.je-question'),press=()=>h.document.querySelector('.je-hidden-management-unhide-all').click();
 h.api.showManagementPanel();
 press();assert.match(question().textContent,/hidden_content_clear_confirm/);question().querySelector('.je-question-no').click();await tick();
 assert.equal(question(),null);assert.equal(h.api.getHiddenCount(),2);
 press();question().querySelector('.je-question-yes').click();await tick();assert.equal(h.api.getHiddenCount(),0);
 press();assert.ok(question());h.switchUser();assert.equal(question(),null);assert.equal(h.document.querySelector('.je-hidden-management-overlay'),null);
});
test('admin malformed loads return null instead of an authoritative empty list',async t=>{
 const h=setup(t,{ajax:async()=>({users:'bad',hiddenContent:{items:[]}})});assert.equal(await h.api.fetchHiddenContentUsers(),null);assert.equal(await h.api.fetchUserHiddenItemsForAdmin('u'),null);
});
test('a user whose list the server could not read is offered as such, not as having nothing hidden',async t=>{
 const h=setup(t,{html:'<div id="management"></div>',ajax:async()=>({users:[{userId:'a',userName:'Alice',count:0,unreadable:true},{userId:'b',userName:'Bob',count:2,unreadable:false}]})});
 h.page.renderForCustomTab(h.document.querySelector('#management'));for(let i=0;i<5;i++)await tick();
 assert.deepEqual([...h.document.querySelectorAll('.je-hidden-admin-user-filter option')].slice(1).map(o=>o.textContent),['Alice (?)','Bob (2)']);
});
test('admin selected-user load rejects an out-of-order completion',async t=>{
 const a=deferred(),b=deferred();const h=setup(t,{ajax:request=>request.url.endsWith('/a')?a.promise:b.promise});
 h.page.state.adminUsers=[{userId:'a',userName:'A',count:1},{userId:'b',userName:'B',count:1}];
 const first=h.page.onAdminUserChange('a'),second=h.page.onAdminUserChange('b');
 b.resolve({hiddenContent:{items:{b:{itemId:'b'}},settings:{}}});await second;
 a.resolve({hiddenContent:{items:{a:{itemId:'a'}},settings:{}}});await first;
 assert.equal(h.page.state.adminItemsUserId,'b');assert.equal(h.page.state.adminItems[0]._key,'b');
});
test('administrator: a confirmation left open while another user is chosen changes nothing, and an account change empties the page',async t=>{
 const writes=[],list=id=>({hiddenContent:{items:{[id]:{itemId:id,name:id==='a'?'Alice secret':'Bob secret',type:'Movie'}},settings:{}}});
 const h=setup(t,{html:'<div id="management"></div>',ajax:async request=>{
  if(request.url.includes('/admin/hidden-content-users'))return {users:[{userId:'a',userName:'Alice',count:1},{userId:'b',userName:'Bob',count:1}]};
  const user=/\/admin\/hidden-content\/(\w)$/.exec(request.url)?.[1];if(user)return list(user);
  if(request.type==='POST')writes.push(request.url);return {success:true};
 }});
 const page=h.document.querySelector('#management'),settled=async()=>{for(let i=0;i<5;i++)await tick();h.frames();};
 h.page.renderForCustomTab(page);await settled();
 const select=page.querySelector('.je-hidden-admin-user-filter');select.value='a';select.dispatchEvent(new h.window.Event('change',{bubbles:true}));await settled();
 assert.match(page.textContent,/Alice secret/);
 page.querySelector('.je-hidden-admin-edit-toggle').click();await settled();page.querySelector('.je-hidden-item-unhide').click();await settled();
 assert.ok(h.document.querySelector('.je-hide-confirm-overlay'));
 h.page.onAdminUserChange('b');h.document.querySelector('.je-hide-confirm-hide').click();await settled();
 assert.match(page.textContent,/Bob secret/);assert.doesNotMatch(page.textContent,/Alice secret/);
 assert.deepEqual(writes.filter(url=>url.endsWith('/unhide')),[]);
 h.switchUser();h.ready();await settled();assert.equal(page.childElementCount,0);
});
test('administrator: leaving before another user\'s list has arrived brings back the own list, not a wait without end',async t=>{
 const list=deferred();const h=setup(t,{html:'<div id="management"></div>',items:{own:{itemId:'own',name:'Mine',type:'Movie'}},
  ajax:async request=>request.url.includes('/admin/hidden-content-users')?{users:[{userId:'a',userName:'Alice',count:1}]}:list.promise});
 const page=h.document.querySelector('#management'),go=hash=>h.window.history.replaceState({},'',hash),settled=async()=>{for(let i=0;i<5;i++)await tick();h.frames();};
 go('#/home?tab=4');h.page.renderForCustomTab(page);await settled();
 const chosen=h.page.onAdminUserChange('a');go('#/details?id=1');
 list.resolve({hiddenContent:{items:{a:{itemId:'a',name:'Alice secret',type:'Movie'}},settings:{}}});await chosen;
 go('#/home?tab=4');h.page.renderForCustomTab(page);await settled();
 assert.match(page.textContent,/Mine/);assert.equal(page.querySelector('.je-hidden-admin-user-filter').value,'');
});
for(const kind of ['other user','own list'])test(`Hidden Content answers that come when the window is closed already are let go without an error (${kind})`,async t=>{
 const late=[],pending=deferred();let asked=false;
 const hear=e=>late.push(String(e));process.on('unhandledRejection',hear);t.after(()=>process.off('unhandledRejection',hear));
 const h=setup(t,{html:'<div id="management"></div>',reads:kind==='own list',ajax:async request=>{
  if(request.url.includes('/admin/hidden-content-users'))return {users:[{userId:'a',userName:'Alice',count:1}]};
  asked=true;return pending.promise;
 }});
 const page=h.document.querySelector('#management');
 if(kind==='own list'){
  h.JE.userConfig.hiddenContent=null;h.ready();
  h.JE.hiddenContentPage.renderForCustomTab(page);
  await until(()=>asked,'own list read is on its way');
  h.close();
  pending.resolve({items:{a:{itemId:'a',name:'Mine',type:'Movie'}},settings:{}});
 }else{
  h.JE.hiddenContentPage.renderForCustomTab(page);
  const select=await until(()=>page.querySelector('.je-hidden-admin-user-filter'),'user picker was drawn');
  select.value='a';select.dispatchEvent(new h.window.Event('change',{bubbles:true}));
  await until(()=>asked,'other user list read is on its way');
  h.close();
  pending.resolve({hiddenContent:{items:{a:{itemId:'a',name:'Alice secret',type:'Movie'}},settings:{}}});
 }
 await settle();
 assert.deepEqual(late,[]);
 assert.deepEqual(h.errors,[]);
});
test('a kept card still unhides after its page container was replaced',async t=>{
 const h=setup(t,{html:'<div id="first"></div>',items:{a:{itemId:'a',name:'Mine',type:'Movie'}}});
 const first=h.document.querySelector('#first');
 h.JE.hiddenContentPage.renderForCustomTab(first);
 const card=first.querySelector('.je-hidden-item-card');assert.ok(card);
 first.remove();
 const second=h.document.createElement('div');h.document.body.appendChild(second);
 h.JE.hiddenContentPage.renderForCustomTab(second);
 assert.equal(second.querySelector('.je-hidden-item-card'),card,'the same card was kept');
 card.querySelector('.je-hidden-item-unhide').click();
 h.document.querySelector('.je-hide-confirm-hide').click();
 assert.equal(h.api.isHidden('a'),false);
});
test('administrator: what could not be unhidden for another user says so and is not left faded out',async t=>{
 const film={itemId:'film',name:'A film',type:'Movie'},episode=n=>({itemId:'e'+n,name:'Part '+n,type:'Episode',seriesId:'show',seriesName:'A show',seasonNumber:1,episodeNumber:n});
 const h=setup(t,{html:'<div id="management"></div>',ajax:async request=>{
  if(request.url.includes('/admin/hidden-content-users'))return {users:[{userId:'a',userName:'Alice',count:3}]};
  if(request.url.endsWith('/unhide'))throw Object.assign(new Error('HTTP 503'),{status:503});
  return {hiddenContent:{items:{film,e1:episode(1),e2:episode(2)},settings:{}}};
 }});
 const said=[];h.JE.toast=text=>{said.push(text);};
 const page=h.document.querySelector('#management'),settled=async()=>{for(let i=0;i<5;i++)await tick();h.frames();};
 h.page.renderForCustomTab(page);await settled();await h.page.onAdminUserChange('a');await settled();
 page.querySelector('.je-hidden-admin-edit-toggle').click();await settled();
 const unhide=async selector=>{page.querySelector(selector).click();h.document.querySelector('.je-hide-confirm-hide').click();await new Promise(resolve=>setTimeout(resolve,400));await settled();};
 await unhide('.je-hidden-item-unhide');
 assert.deepEqual(said.splice(0),['hidden_content_admin_unhide_failed']);
 assert.match(page.textContent,/A film/);assert.equal(page.querySelector('.je-hidden-item-removing'),null);
 page.querySelector('.je-hidden-group-expand')?.click();
 await unhide('.je-hidden-group-item-unhide');
 assert.deepEqual(said,['hidden_content_admin_unhide_failed']);
 assert.deepEqual([...page.querySelectorAll('.je-hidden-group-item')].map(row=>row.style.opacity),['','']);
});
test('administrator: a list that could not be loaded is asked for again with a button, which a keyboard and a TV remote reach',async t=>{
 let away=true;
 const h=setup(t,{html:'<div id="management"></div>',ajax:async request=>{
  if(request.url.includes('/admin/hidden-content-users'))return {users:[{userId:'a',userName:'Alice',count:1}]};
  if(away)throw Object.assign(new Error('HTTP 503'),{status:503});
  return {hiddenContent:{items:{film:{itemId:'film',name:'A film',type:'Movie'}},settings:{}}};
 }});
 const page=h.document.querySelector('#management'),settled=async()=>{for(let i=0;i<5;i++)await tick();h.frames();};
 h.page.renderForCustomTab(page);await settled();await h.page.onAdminUserChange('a');await settled();
 assert.match(page.textContent,/hidden_content_admin_load_error/);
 const again=page.querySelector('.je-page-state button');
 assert.equal(again?.textContent,'discovery_retry');
 away=false;again.click();await settled();
 assert.doesNotMatch(page.textContent,/hidden_content_admin_load_error/);assert.match(page.textContent,/A film/);
});
test('administrator: an unhide that fails late is said wherever the page is by then, and the list shows what the server has',async t=>{
 const film=id=>({itemId:id,name:'Film '+id,type:'Movie'}),held={a:{f1:film('f1'),f2:film('f2')},b:{f3:film('f3')}},sent=[];let slow=null;
 const h=setup(t,{html:'<div id="management"></div>',ajax:async request=>{
  if(request.url.includes('/admin/hidden-content-users'))return {users:[{userId:'a',userName:'Alice',count:2},{userId:'b',userName:'Bob',count:1}]};
  if(/\/(un)?hide$/.test(request.url)){const answer=deferred();sent.push(answer);return answer.promise;}
  return {hiddenContent:{items:await slow??structuredClone(held[request.url.at(-1)]),settings:{}}};
 }});
 const said=[];h.JE.toast=text=>{said.push(text);};h.JE.t=(key,values)=>[key,...Object.values(values??{})].join(' ');
 const page=h.document.querySelector('#management'),settled=async()=>{for(let i=0;i<6;i++)await tick();h.frames();};
 const names=()=>[...page.querySelectorAll('.je-hidden-item-name')].map(name=>name.textContent.trim()).sort();
 const fail=async()=>{sent.shift().reject(Object.assign(new Error('HTTP 504'),{status:504}));await settled();};
 h.page.renderForCustomTab(page);await settled();
 const choose=async user=>{await h.page.onAdminUserChange(user);await settled();h.page.state.adminEditMode=true;};
 const failed='hidden_content_admin_unhide_failed Alice';

 await choose('a');h.page.handleUnhide('f1');await settled();
 await choose('b');await fail();
 assert.deepEqual(said.splice(0),[failed],'another user is on the page: it says whose title it was');
 assert.deepEqual(names(),['Film f3'],'and that page stays as it is');

 await choose('a');h.page.handleUnhide('f1');await settled();
 delete held.a.f1; // The server was only slow.
 await fail();
 assert.deepEqual(said.splice(0),[failed]);
 assert.deepEqual(names(),['Film f2']);
 assert.equal(h.page.state.adminUsers.find(user=>user.userId==='a').count,1);

 // A second title is unhidden while the list is read again after the first failed: the older list does not bring it back.
 held.a.f4=film('f4');await choose('a');h.page.handleUnhide('f2');h.page.handleUnhide('f4');await settled();
 const reading=deferred(),stored=structuredClone(held.a);slow=reading.promise;await fail();
 sent.shift().resolve({success:true});await settled();assert.deepEqual(names(),['Film f2']);
 slow=null;reading.resolve(stored);await settled();assert.deepEqual(names(),['Film f2']);
 assert.deepEqual(said.splice(0),[failed]);

 h.page.handleUnhide('f2');await settled();h.switchUser();await fail();
 assert.deepEqual(said,[],'nothing is said to somebody else');
});
test('administrator: a title that could not be hidden for somebody is said, also when the window is closed by then',async t=>{
 const h=setup(t,{html:'<div id="management"></div>',ajax:async request=>{if(/\/hide$/.test(request.url))return refused.promise;return {hiddenContent:{items:{},settings:{}}};}}),refused=deferred();
 const said=[];h.JE.toast=text=>{said.push(text);};h.JE.t=(key,values)=>[key,...Object.values(values??{})].join(' ');
 h.page.state.adminEditMode=true;
 const grid=await adminSearch(h,{library:async()=>({Items:[{Id:'lib1',Name:'Alpha',Type:'Movie'}]}),seerr:async()=>({results:[]})});
 const hide=[...grid.querySelectorAll('button')].find(button=>button.textContent.startsWith('hidden_content_admin_add_hide'));hide.click();await tick();
 h.document.querySelector('.je-hidden-admin-add-overlay .je-hidden-management-close').click();
 refused.reject(Object.assign(new Error('HTTP 504'),{status:504}));for(let i=0;i<5;i++)await tick();
 assert.deepEqual(said,['hidden_content_admin_hide_failed A']);
});
test('administrator: with "Add items" open, what failed is said above the window and with the plain name of the user',async t=>{
 const css=readFileSync(new URL('../../../../client/src/features/hidden-content/hidden-content.css',import.meta.url),'utf8'),layers=[...css.matchAll(/z-index: (\d+)/g)].map(([,layer])=>Number(layer));
 const h=setup(t,{html:'<div id="management"></div>',ajax:async request=>{if(/\/(un)?hide$/.test(request.url))throw Object.assign(new Error('HTTP 504'),{status:504});return {hiddenContent:{items:{f1:{itemId:'f1',name:'Film',type:'Movie'}},settings:{}}};}});
 h.JE.t=(key,values)=>[key,...Object.values(values??{})].join(' ');
 h.JE.toast=html=>{const node=h.document.createElement('div');node.className='said';node.style.zIndex='99999';node.innerHTML=html;h.document.body.append(node);return node;};
 h.page.state.adminEditMode=true;
 const grid=await adminSearch(h,{library:async()=>({Items:[{Id:'lib1',Name:'Alpha',Type:'Movie'}]}),seerr:async()=>({results:[]})});
 h.page.state.adminUserName='<b>A</b>';
 [...grid.querySelectorAll('button')].find(button=>button.textContent.startsWith('hidden_content_admin_add_hide')).click();h.page.handleUnhide('f1');
 for(let i=0;i<6;i++)await tick();
 const said=[...h.document.querySelectorAll('.said')];
 assert.deepEqual(said.map(node=>node.textContent).sort(),['hidden_content_admin_hide_failed <b>A</b>','hidden_content_admin_unhide_failed <b>A</b>']);
 for(const node of said)assert.ok(Number(node.style.zIndex)>Math.max(...layers),'nothing of this page lies over it');
});
test('administrator: the choice of users that did not come is asked for again when the tab is opened again',async t=>{
 let down=true,asked=0;
 const h=setup(t,{html:'<div id="management"></div>',ajax:async request=>{
  if(!request.url.includes('/admin/hidden-content-users'))return {success:true};
  asked++;if(down)throw Object.assign(new Error('HTTP 503'),{status:503});return {users:[{userId:'a',userName:'Alice',count:1}]};
 }});
 const page=h.document.querySelector('#management'),settled=async()=>{for(let i=0;i<5;i++)await tick();h.frames();};
 const open=async()=>{h.page.renderForCustomTab(page);await settled();};
 await open();assert.equal(asked,1);assert.equal(page.querySelector('.je-hidden-admin-user-filter'),null);
 down=false;await open();
 assert.match(page.querySelector('.je-hidden-admin-user-filter').textContent,/Alice/);
 await open();assert.equal(asked,2,'once it is there nobody asks again');
});
test('admin sent unhide must not prune another selected user on completion',async t=>{
 const pending=deferred();const h=setup(t,{ajax:()=>pending.promise});
 Object.assign(h.page.state,{selectedAdminUserId:'a',adminItemsUserId:'a',adminEditMode:true,adminItems:[{_key:'shared',itemId:'shared'}]});
 h.page.handleUnhide('shared');Object.assign(h.page.state,{selectedAdminUserId:'b',adminItemsUserId:'b',adminItems:[{_key:'shared',itemId:'shared'}],adminLoadToken:1});
 pending.resolve({success:true});await tick();assert.equal(h.page.state.adminItems.length,1);
});
test('admin confirmation is invalidated by selecting another target without a session change',t=>{
 const h=setup(t);Object.assign(h.page.state,{selectedAdminUserId:'a',adminEditMode:true});let calls=0;
 h.page.showUnhideConfirmation('Unhide?',()=>calls++);h.page.state.selectedAdminUserId='b';h.page.state.adminLoadToken++;
 h.document.querySelector('.je-hide-confirm-hide').click();assert.equal(calls,0);
});
test('account change immediately clears own and administrator management page content',t=>{
 const h=setup(t,{html:'<div id="je-hidden-content-container">Private title</div><div id="je-hidden-content-container-tab">Another title</div>'});h.switchUser();assert.equal(h.document.getElementById('je-hidden-content-container').textContent,'');assert.equal(h.document.getElementById('je-hidden-content-container-tab').textContent,'');
});
test('whole document writes are serialized and preserve latest local intent',async t=>{
 const first=deferred(),writes=[];let count=0;
 const h=setup(t,{ajax:request=>{writes.push(JSON.parse(request.data));return ++count===1?first.promise:Promise.resolve({});}});
 h.api.hideItem({itemId:'a'});const saveA=h.api.flushPendingSave();await tick();h.api.hideItem({itemId:'b'});const saveB=h.api.flushPendingSave();await tick();assert.equal(writes.length,1);
 first.resolve({});await Promise.all([saveA,saveB]);assert.equal(writes.length,2);assert.deepEqual(Object.keys(writes[1].items),['a','b']);
});
test('sent scoped write reconciles after route change but cannot affect a new account',async t=>{
 const pending=deferred();const h=setup(t,{ajax:()=>pending.promise});
 const result=h.home.removeFromHomeSurface('a','nextup');await tick();h.switchUser();pending.resolve({success:true});
 assert.equal(await result,true);assert.equal(h.api.getHiddenCount(),0);
});
test('scoped write flush awaiting another write rejects account switch before sending',async t=>{
 const pending=deferred();let requests=0;const h=setup(t,{ajax:()=>{requests++;return pending.promise;}});
 h.api.hideItem({itemId:'a'});const save=h.api.flushPendingSave();await tick();const scoped=h.home.removeFromHomeSurface('b','nextup');h.switchUser();pending.resolve({});await save;assert.equal(await scoped,false);assert.equal(requests,1);
});
test('hide and undo preserve unrelated stored extensions in the shipped assets',async t=>{
 let held={items:{},settings:{},extension:{v:1}},sent;const h=setup(t,{reads:true,ajax:async request=>{if(request.type==='GET')return structuredClone(held);sent=held=JSON.parse(request.data);return {};}});
 // The hide is saved first: a hide undone before its save writes nothing.
 h.api.getHiddenData().extension={v:1};h.api.hideItem({itemId:'a',name:'A'});await h.api.flushPendingSave();assert.ok(sent.items.a);assert.equal(sent.extension.v,1);
 h.document.querySelector('.je-undo-btn').click();await h.api.flushPendingSave();assert.deepEqual(sent.items,{});assert.equal(sent.extension.v,1);
});
test('malformed scoped mutation acknowledgement does not mark an item hidden',async t=>{
 const h=setup(t,{ajax:async()=>({success:'yes'})});assert.equal(await h.home.removeFromHomeSurface('a','nextup'),false);assert.equal(h.api.getHiddenCount(),0);
});
test('undo restores an earlier home scope and unknown fields instead of deleting the prior policy',async t=>{
 let saved;const h=setup(t,{items:{a:{itemId:'a',hideScope:'nextup',future:42}},ajax:async request=>{saved=JSON.parse(request.data);return {};}});
 // The hide is saved first: a hide undone before its save writes nothing.
 h.api.hideItem({itemId:'a',hideScope:'global'});await h.api.flushPendingSave();assert.equal(saved.items.a.hideScope,'global');
 assert.equal(h.api.isHidden('a'),true);h.document.querySelector('.je-undo-btn').click();await h.api.flushPendingSave();
 assert.equal(saved.items.a.hideScope,'nextup');assert.equal(saved.items.a.future,42);assert.equal(h.api.isHidden('a'),false);
});
test('disabling a scoped-only policy restores its native card',t=>{
 const h=setup(t,{items:{a:{itemId:'a',hideScope:'nextup'}},html:'<div class="section nextup"><div class="card" data-id="a"></div></div>'});h.api.filterNativeCards();h.frames();assert.equal(h.document.querySelectorAll('.je-hidden').length,1);h.api.updateSettings({enabled:false});h.frames();assert.equal(h.document.querySelectorAll('.je-hidden').length,0);
});
test('scoped merge does not narrow a legacy entry with implicit global scope',t=>{
 const h=setup(t,{items:{a:{itemId:'a',future:42}}});h.api.markScopedHidden('a','nextup');assert.equal(h.api.getHiddenData().items.a.hideScope,'global');assert.equal(h.api.isHidden('a'),true);
});
test('GUID unhide removes equivalent storage aliases while retaining unrelated TMDB records',t=>{
 const h=setup(t,{items:{'aa-bb':{itemId:'AA-BB'},aabb:{itemId:'aabb'},'tmdb-5':{tmdbId:5}}});h.api.unhideItem('AA-BB');assert.equal(h.api.getHiddenCount(),1);assert.equal(h.api.isHiddenByTmdbId(5),true);
});
test('already-sent scoped mutation reconciles policy after leaving its view',async t=>{
 const pending=deferred();const h=setup(t,{ajax:()=>pending.promise,html:'<div class="card" data-id="a"></div>'});const card=h.document.querySelector('.card');
 const saving=h.home.removeFromHomeSurface('a','nextup',card);await tick();h.document.dispatchEvent(new h.window.Event('viewhide'));pending.resolve({success:true});assert.equal(await saving,true);assert.equal(h.api.isHiddenOnSurface('a','nextup'),true);assert.equal(card.classList.contains('je-hidden'),true,'gone since the press');
});
const NEXT_UP='<div class="section nextup"><h2>Next Up</h2>'+['a','b','c'].map(id=>`<div class="card" data-id="${id}" data-type="Episode"><div class="cardBox"><input type="checkbox" class="chkItemSelect" checked><span class="cardText">${id}</span></div></div>`).join('')+'</div>';
const hiddenCards=h=>[...h.document.querySelectorAll('.card.je-hidden')].map(card=>card.dataset.id);
test('a removed card is gone in the press, stays gone while the server is asked, and comes back when it refuses',async t=>{
 const pending=deferred(),said=[];const h=setup(t,{ajax:r=>r.url.includes('/hide/')?pending.promise:Promise.resolve({}),html:NEXT_UP});
 h.JE.toast=text=>said.push(text);
 const removing=h.home.removeFromHomeSurface('a','nextup',h.document.querySelector('.card'));
 assert.deepEqual(hiddenCards(h),['a'],'before anything was asked');
 assert.equal(h.home.removeFromHomeSurface('a','nextup'),removing,'pressed twice it is one removal');
 await tick();h.api.filterAllNativeCards();assert.deepEqual(hiddenCards(h),['a'],'the filter knows of it');
 // Jellyfin draws the row anew meanwhile.
 const again=h.document.createElement('div');again.className='card';again.dataset.id='a';h.document.querySelector('.card').replaceWith(again);
 h.api.filterAllNativeCards();assert.deepEqual(hiddenCards(h),['a']);
 pending.reject(Object.assign(new Error('no'),{statusText:'Service Unavailable'}));assert.equal(await removing,false);await tick();h.frames();
 assert.deepEqual(hiddenCards(h),[]);assert.deepEqual(said,['remove_continue_watching_error_api']);assert.equal(h.api.getHiddenCount(),0);
});
test('a refused removal brings the card back also when the row was drawn anew and the next removal is through at once',async t=>{
 const first=deferred();const h=setup(t,{ajax:r=>r.url.endsWith('/hide/a')?first.promise:Promise.resolve({success:true}),html:NEXT_UP});
 const [a,b]=h.document.querySelectorAll('.card'),refused=h.home.removeFromHomeSurface('a','nextup',a);await tick();
 const again=h.document.createElement('div');again.className='card';again.dataset.id='a';a.replaceWith(again);h.api.filterAllNativeCards();
 const removed=h.home.removeFromHomeSurface('b','nextup',b);await tick();first.reject(new Error('it is gone'));
 assert.deepEqual([await refused,await removed],[false,true]);h.frames();
 assert.deepEqual(hiddenCards(h),['b']);
});
test('with Hidden Content off a removed card stays away, also when the next removal is refused',async t=>{
 // The stored list has the removal and is still switched off.
 const entry={itemId:'a',name:'A',type:'Episode',tmdbId:'',hiddenAt:'2026-01-01T00:00:00.000Z',posterPath:'',seriesId:'',seriesName:'',seasonNumber:null,episodeNumber:null,hideScope:'nextup'},reads=[];
 const h=setup(t,{settings:{enabled:false},reads:true,html:NEXT_UP,ajax:async r=>{
  if(r.url.endsWith('/hide/b'))throw new Error('no');
  if(r.url.endsWith('/hide/a'))return {success:true,entry};
  reads.push(r.url);return {items:{a:entry},settings:{enabled:false}};
 }});
 const [a,b]=h.document.querySelectorAll('.card');
 assert.equal(await h.home.removeFromHomeSurface('a','nextup',a),true);await tick();h.frames();
 assert.deepEqual([hiddenCards(h),reads.length,h.api.getHiddenCount()],[['a'],1,1]);
 assert.equal(await h.home.removeFromHomeSurface('b','nextup',b),false);await tick();h.frames();assert.deepEqual(hiddenCards(h),['a']);
});
test('in a row JE does not know a removed card stays away while the list has the title, and comes back when another device unhides it or the server refuses',async t=>{
 const row=(heading,ids)=>`<div class="verticalSection"><h2 class="sectionTitle">${heading}</h2>${ids.map(id=>`<div class="card" data-id="${id}" data-type="Movie" data-positionticks="5"></div>`).join('')}</div>`;
 const h=setup(t,{ajax:r=>r.url.endsWith('/hide/c')?Promise.reject(new Error('no')):Promise.resolve({success:true}),html:row('Weiterschauen',['a','b','c'])+row('Neueste Filme',['a','b','c'])});
 const [a,b,c,...others]=h.document.querySelectorAll('.card'),shown=()=>[a,b,c].map(card=>!card.classList.contains('je-hidden'));
 assert.equal(h.JE.detectCardRowSurface(a),null);
 assert.equal(await h.home.removeFromHomeSurface('a','continuewatching',a),true);h.frames();assert.deepEqual(shown(),[false,true,true],'removed');
 assert.equal(await h.home.removeFromHomeSurface('b','continuewatching',b),true);h.frames();assert.deepEqual(shown(),[false,false,true]);
 assert.equal(await h.home.removeFromHomeSurface('c','continuewatching',c),false);h.frames();assert.deepEqual(shown(),[false,false,true],'refused');
 assert.deepEqual([a,b,c,...others].map(card=>card.hasAttribute('data-je-removed-from')),[true,true,false,false,false,false]);
 assert.equal(others.some(card=>card.classList.contains('je-hidden')),false,'the same titles in another row');
 const {items,settings}=structuredClone(h.api.getHiddenData());delete items.a;
 h.api.takeStored({items,settings});h.frames();assert.deepEqual(shown(),[true,false,true],'unhidden on another device');
});
test('a removal the server refuses does not take back the one pressed after it',async t=>{
 const first=deferred();const h=setup(t,{ajax:r=>r.url.endsWith('/hide/a')?first.promise:Promise.resolve({success:true}),html:NEXT_UP});
 const [a,b]=h.document.querySelectorAll('.card'),refused=h.home.removeFromHomeSurface('a','nextup',a);await tick();
 const removed=h.home.removeFromHomeSurface('b','nextup',b);await tick();first.reject(new Error('it is gone'));
 assert.deepEqual([await refused,await removed],[false,true]);h.frames();
 assert.deepEqual(hiddenCards(h),['b']);
});
test('several removed at once are all gone in the press, and one sentence tells of those that come back',async t=>{
 const answers=[],said=[];const h=setup(t,{ajax:r=>{if(!r.url.includes('/hide/'))return Promise.resolve({});const answer=deferred();answers.push({url:r.url,...answer});return answer.promise;},
  html:NEXT_UP+'<button class="btnCloseSelectionPanel"></button><div class="actionSheet"><div class="actionSheetScroller"><button class="actionSheetMenuItem" data-id="selectall"></button></div></div>'});
 h.JE.toast=(text,_ms,{unseen}={})=>unseen||said.push(text);let closed=0;h.document.querySelector('.btnCloseSelectionPanel').addEventListener('click',()=>closed++);
 h.JE.core.ui.rememberFocus=()=>()=>{};
 h.JE.addMultiSelectRemoveButton();h.document.querySelector('[data-id="je-multiselect-remove"]').click();
 h.document.querySelector('.actionSheet').dispatchEvent(new h.window.CustomEvent('close'));await tick(); // Jellyfin's menu has closed.
 [...h.document.querySelectorAll('.je-remove-confirm-overlay button')].at(-1).click();await Promise.resolve();
 assert.deepEqual([hiddenCards(h),closed],[['a','b','c'],1]);
 for(let i=0;i<3;i++){await tick();await tick();const answer=answers[i];if(answer.url.endsWith('/a'))answer.resolve({success:true});else answer.reject(new Error('no'));}
 await tick();await tick();h.frames();
 assert.deepEqual(hiddenCards(h),['a']);assert.equal(said.length,1);
});
test('the hide question of a Next Up card is there in the press, and the card goes with the answer',async t=>{
 const item=deferred(),reads=[];const h=setup(t,{settings:{showButtonLibrary:true},html:NEXT_UP});
 h.window.ApiClient.getItem=(_user,id)=>{reads.push(id);return id==='a'?item.promise:Promise.resolve({Id:id,Type:'Series',ProviderIds:{Tmdb:'77'}});};
 h.api.addLibraryHideButtons();h.document.querySelector('.je-hide-btn').click();
 const choices=[...h.document.querySelectorAll('.je-hide-confirm-buttons button')];
 assert.deepEqual(choices.map(button=>button.textContent),['hidden_content_confirm_hide_nextup_only','hidden_content_confirm_hide_episode','hidden_content_confirm_hide_show','hidden_content_confirm_cancel']);
 choices[2].click();assert.deepEqual(hiddenCards(h),['a']);assert.equal(h.api.getHiddenCount(),0,'not known yet which show it is');
 item.resolve({Id:'a',Type:'Episode',Name:'Pilot',SeriesId:'show',SeriesName:'Show',ParentIndexNumber:1,IndexNumber:1});await tick();await tick();
 const [entry]=h.api.getAllHiddenItems();assert.deepEqual([entry.itemId,entry.name,entry.type,entry.tmdbId],['show','Show','Series','77']);assert.deepEqual(reads,['a','show']);
});
test('a title that cannot be read is hidden with what its card says, and the show an episode is of is not taken for its name',async t=>{
 const reads=[],h=setup(t,{settings:{showButtonLibrary:true},html:NEXT_UP});h.window.ApiClient.getItem=(_user,id)=>{reads.push(id);return Promise.reject(new Error('busy'));};
 h.api.addLibraryHideButtons();h.document.querySelector('.je-hide-btn').click();h.document.querySelector('.je-hide-confirm-hide').click();
 assert.deepEqual(hiddenCards(h),['a']);await tick();await tick();
 const [entry]=h.api.getAllHiddenItems();assert.deepEqual([entry.itemId,entry.name,entry.seriesName,entry.type,entry.hideScope],['a','','a','Episode','nextup']);
 assert.deepEqual([reads,hiddenCards(h)],[['a','a'],['a']],'asked once more');
});
// A library, a collection or the cast, not one of Home's two rows.
const LIBRARY=(id,type)=>`<div id="library"><div class="card${type==='Person'?' personCard':''}" data-id="${id}"${type==='Person'?'':` data-type="${type}"`}><div class="cardBox"><span class="cardText">${id}</span></div></div></div>`;
const TITLES={
 Movie:{Id:'film',Type:'Movie',Name:'Film',ProviderIds:{Tmdb:'603'}},
 Series:{Id:'show',Type:'Series',Name:'Show',ProviderIds:{Tmdb:'77'}},
 Season:{Id:'s2',Type:'Season',Name:'Season 2',SeriesId:'show',SeriesName:'Show',IndexNumber:2,ProviderIds:{Tmdb:'8'}},
 Episode:{Id:'e3',Type:'Episode',Name:'Pilot',SeriesId:'show',SeriesName:'Show',ParentIndexNumber:2,IndexNumber:3,ProviderIds:{Tmdb:'5'}},
 Person:{Id:'p',Type:'Person',Name:'Ann',ProviderIds:{Tmdb:'9'}},
};
const pressHide=h=>{h.api.addLibraryHideButtons();h.document.querySelector('.je-hide-btn').click();h.document.querySelector('.je-hide-confirm-hide')?.click();};
const keptOf=({itemId,name,type,tmdbId,seriesId,seriesName,seasonNumber,episodeNumber,hideScope})=>({itemId,name,type,tmdbId,seriesId,seriesName,seasonNumber,episodeNumber,hideScope});
for(const [type,read] of Object.entries(TITLES))for(const asks of [true,false])test(`the button of a library card puts a ${type} onto the list as its own page does${asks?'':', also without the question'}`,async t=>{
 const h=setup(t,{settings:{showButtonLibrary:true,showButtonCast:true,showHideConfirmation:asks},html:LIBRARY(read.Id,type)});h.window.ApiClient.getItem=async()=>read;
 pressHide(h);assert.deepEqual(hiddenCards(h),[read.Id],'gone in the press');await tick();await tick();h.frames();
 const [entry]=h.api.getAllHiddenItems();
 assert.deepEqual(keptOf(entry),{itemId:read.Id,name:read.Name,type,tmdbId:read.ProviderIds.Tmdb,seriesId:read.SeriesId??'',seriesName:read.SeriesName??'',seasonNumber:read.ParentIndexNumber??null,episodeNumber:read.IndexNumber??null,hideScope:'global'});
 assert.deepEqual([hiddenCards(h),h.api.getHiddenCount(),h.api.isHiddenByTmdbId(603,'movie'),h.api.isHiddenByTmdbId(77,'tv'),h.api.isHiddenByTmdbId(77,'movie')],[[read.Id],1,type==='Movie',type==='Series',false]);
});
test('a show hidden on its library card stays away while the server is slow, and is known as a show when it does not answer',async t=>{
 const h=setup(t,{settings:{showButtonLibrary:true},html:LIBRARY('show','Series')});h.window.ApiClient.getItem=()=>new Promise((_,no)=>setTimeout(no,4000,new Error('busy')));
 pressHide(h);const library=h.document.getElementById('library');library.innerHTML=library.innerHTML.replace(' je-hidden','');h.api.filterAllNativeCards();
 assert.deepEqual([hiddenCards(h),h.api.getHiddenCount()],[['show'],0],'drawn anew meanwhile');
 await advance(9000);h.frames();
 const [entry]=h.api.getAllHiddenItems();assert.deepEqual([entry.itemId,entry.name,entry.type,hiddenCards(h)],['show','show','Series',['show']]);
});
test('a hidden collection takes no film or show with the same number out of Discover',async t=>{
 const h=setup(t,{settings:{showButtonLibrary:true,experimentalHideCollections:true},html:LIBRARY('set','BoxSet')});h.window.ApiClient.getItem=async()=>({Id:'set',Type:'BoxSet',Name:'Set',ProviderIds:{Tmdb:'10'}});
 pressHide(h);await tick();await tick();h.frames();
 assert.deepEqual([h.api.isHidden('set'),h.api.isHiddenByTmdbId(10,'movie'),h.api.isHiddenByTmdbId(10,'tv')],[true,false,false]);
});
const PILOT={Id:'a',Type:'Episode',Name:'Pilot',SeriesId:'show',SeriesName:'Show',ParentIndexNumber:1,IndexNumber:2,ProviderIds:{Tmdb:'5'}};
const slow=answer=>new Promise(resolve=>setTimeout(resolve,10000,answer));
for(const [choice,button,scope] of [['this row only',0,'nextup'],['everywhere',1,'global']])test(`a title hidden ${choice} comes onto the list with its own names and numbers when the server needs ten seconds, and its card is gone since the press`,async t=>{
 const h=setup(t,{settings:{showButtonLibrary:true},html:NEXT_UP});h.window.ApiClient.getItem=()=>slow(PILOT);
 h.api.addLibraryHideButtons();h.document.querySelector('.je-hide-btn').click();h.document.querySelectorAll('.je-hide-confirm-buttons button')[button].click();
 assert.deepEqual(hiddenCards(h),['a']);await advance(5000);
 // Jellyfin draws the row anew meanwhile.
 const again=h.document.createElement('div');again.className='card';again.dataset.id='a';h.document.querySelector('.card').replaceWith(again);h.api.filterAllNativeCards();
 assert.deepEqual([hiddenCards(h),h.api.getHiddenCount()],[['a'],0]);
 await advance(6000);h.frames();
 const [entry]=h.api.getAllHiddenItems();
 assert.deepEqual([entry.itemId,entry.name,entry.seriesName,entry.seasonNumber,entry.episodeNumber,entry.tmdbId,entry.hideScope],['a','Pilot','Show',1,2,'5',scope]);
 assert.deepEqual([hiddenCards(h),h.api.filterCalendarEvents([{title:'Show'}]).length],[['a'],1],'the other episodes stay in the calendar');
});
test('an entire show is hidden with its number for Discover when the server needs ten seconds for the show',async t=>{
 const h=setup(t,{settings:{showButtonLibrary:true},html:NEXT_UP});h.window.ApiClient.getItem=(_user,id)=>id==='a'?Promise.resolve(PILOT):slow({Id:id,Type:'Series',ProviderIds:{Tmdb:'77'}});
 h.api.addLibraryHideButtons();h.document.querySelector('.je-hide-btn').click();h.document.querySelectorAll('.je-hide-confirm-buttons button')[2].click();
 await advance(11000);assert.equal(h.api.isHiddenByTmdbId(77),true);
});
for(const fails of [1,2])test(`an entire show is hidden with its number for Discover, or not at all and said so, when the server fails ${fails===1?'once':'twice'} for the show`,async t=>{
 const said=[],h=setup(t,{settings:{showButtonLibrary:true},html:NEXT_UP});h.JE.toast=text=>said.push(text);let asked=0;
 h.window.ApiClient.getItem=(_user,id)=>id==='a'?Promise.resolve(PILOT):++asked<=fails?Promise.reject(new Error('busy')):Promise.resolve({Id:id,Type:'Series',ProviderIds:{Tmdb:'77'}});
 h.api.addLibraryHideButtons();h.document.querySelector('.je-hide-btn').click();h.document.querySelectorAll('.je-hide-confirm-buttons button')[2].click();
 await advance(1000);h.frames();const once=fails===1;
 assert.deepEqual([asked,h.api.isHiddenByTmdbId(77),h.api.getHiddenCount(),hiddenCards(h)],[2,once,once?1:0,once?['a']:[]]);
 assert.equal(said.includes('discovery_filter_profile_error'),!once);
});
test('a removal while the entire show is being hidden is asked for by itself, and again after the show could not be hidden',async t=>{
 const show=deferred(),asked=[],h=setup(t,{ajax:r=>{if(r.url.includes('/hide/'))asked.push(r.url);return r.url.includes('/hide/')&&asked.length===1?Promise.reject(new Error('no')):Promise.resolve({success:true});},settings:{showButtonLibrary:true},html:NEXT_UP});
 h.window.ApiClient.getItem=()=>show.promise;
 h.api.addLibraryHideButtons();h.document.querySelector('.je-hide-btn').click();h.document.querySelectorAll('.je-hide-confirm-buttons button')[2].click();
 assert.equal(await h.home.removeFromHomeSurface('a','nextup'),false);
 show.reject(new Error('gone'));await tick();await tick();h.frames();assert.deepEqual(hiddenCards(h),[],'both failed');
 assert.equal(await h.home.removeFromHomeSurface('a','nextup'),true);assert.deepEqual([asked.length,hiddenCards(h)],[2,['a']]);
});
for(const [name,answers,hidden] of [
 ['needs ten seconds',[()=>new Promise(resolve=>setTimeout(resolve,10000,PILOT))],['show']],
 ['fails once',[()=>Promise.reject(new Error('busy')),()=>Promise.resolve(PILOT)],['show']],
 ['fails twice',[()=>Promise.reject(new Error('busy')),()=>Promise.reject(new Error('busy'))],[]],
])test(`the entire show is hidden, never only its episode, when the server ${name}`,async t=>{
 const said=[],h=setup(t,{settings:{showButtonLibrary:true},html:NEXT_UP});h.JE.toast=text=>said.push(text);
 h.window.ApiClient.getItem=(_user,id)=>id==='a'?answers.shift()():Promise.resolve({Id:id,Type:'Series'});
 h.api.addLibraryHideButtons();h.document.querySelector('.je-hide-btn').click();h.document.querySelectorAll('.je-hide-confirm-buttons button')[2].click();
 await advance(5000);h.api.filterAllNativeCards();
 assert.deepEqual(hiddenCards(h),hidden.length?['a']:[],'the card, after five seconds');
 await advance(6000);h.frames();
 assert.deepEqual([...h.api.getAllHiddenItems()].map(entry=>entry.itemId),hidden);
 assert.deepEqual(hiddenCards(h),hidden.length?['a']:[],'and at the end');
 assert.equal(said.filter(text=>text==='discovery_filter_profile_error').length,hidden.length?0:1);
});
test('parent lookup cannot hide a recycled card whose item ID changed',async t=>{
 const pending=deferred();const h=setup(t,{items:{series:{itemId:'series'}},ajax:()=>pending.promise,html:'<div class="card" data-id="episode" data-type="Episode"></div>'});h.api.filterNativeCards();h.document.querySelector('.card').dataset.id='other';pending.resolve({Items:[{Id:'episode',SeriesId:'series'}]});await tick();h.frames();assert.equal(h.document.querySelectorAll('.je-hidden').length,0);
});
test('undo restores an emptied home section after its deferred card visibility pass',t=>{
 const h=setup(t,{html:'<div class="section nextup"><h2>Next Up</h2><div class="card" data-id="a"></div></div>'});h.api.hideItem({itemId:'a',hideScope:'nextup'});h.frames();const hidden=()=>h.document.querySelectorAll('.card.je-hidden').length;assert.equal(hidden(),1);assert.equal(h.window.getComputedStyle(h.document.querySelector('.section')).display,'none');h.document.querySelector('.je-undo-btn').click();h.frames();assert.equal(hidden(),0);assert.equal(h.window.getComputedStyle(h.document.querySelector('.section')).display,'block');
});
test('local undo queued during a scoped write survives its later acknowledgement',async t=>{
 const pending=deferred(),writes=[];
 const h=setup(t,{items:{a:{itemId:'a',hideScope:'nextup'}},ajax:request=>{if(request.url.includes('/next-up/hide/'))return pending.promise;writes.push(JSON.parse(request.data));return Promise.resolve({});}});
 const scoped=h.home.removeFromHomeSurface('a','nextup');await tick();h.api.unhideItem('a');const correction=h.api.flushPendingSave();pending.resolve({success:true});assert.equal(await scoped,true);await correction;assert.equal(h.api.getHiddenCount(),0);assert.deepEqual(writes.at(-1).items,{});
});
// BUG-011: the admin add-items search reports a failed search instead of "No matching titles".
async function adminSearch(h,{library,seerr,seerrEnabled=true}){
 h.JE.core.api.fetch=library;if(seerr)h.JE.jellyseerrAPI={search:seerr};h.JE.pluginConfig.JellyseerrEnabled=seerrEnabled;
 Object.assign(h.page.state,{selectedAdminUserId:'a',adminUserName:'A',adminItems:[]});
 h.page.openAdminAddModal();
 const overlay=h.document.querySelector('.je-hidden-admin-add-overlay'),input=overlay.querySelector('.je-hidden-management-search');
 const setTimer=h.window.setTimeout.bind(h.window);h.window.setTimeout=(fn,ms,...rest)=>setTimer(fn,ms===300?0:ms,...rest);// the search debounce
 input.value='alpha';input.dispatchEvent(new h.window.Event('input'));
 await new Promise(resolve=>setTimer(resolve,0));// equal-delay timers run in order, so the debounced search has started
 for(let i=0;i<10;i++)await tick();
 return overlay.querySelector('.je-hidden-management-grid');
}
test('admin add-items search shows an error, not "no matches", when the searches fail',async t=>{
 const h=setup(t);
 const grid=await adminSearch(h,{library:async()=>{throw Error('offline');},seerr:async()=>{throw Error('offline');}});
 assert.doesNotMatch(grid.textContent,/hidden_content_admin_add_none/);
 assert.match(grid.textContent,/hidden_content_admin_add_failed/);
});
test('admin add-items search keeps library results and notes that Seerr results are unavailable when only Seerr fails',async t=>{
 const h=setup(t);
 const grid=await adminSearch(h,{library:async()=>({Items:[{Id:'lib1',Name:'Alpha',Type:'Movie',ProviderIds:{Tmdb:'5'}}]}),seerr:async()=>{throw Error('offline');}});
 assert.equal(grid.querySelectorAll('.je-hidden-item-card').length,1);
 assert.match(grid.textContent,/hidden_content_admin_add_seerr_failed/);
});
test('admin add-items search through the real Seerr API notes that Seerr results are unavailable when its search request fails',async t=>{
 const h=setup(t);for(const file of ['seerr-status.js','api.js'])h.load(`jellyseerr/${file}`);
 h.allowConsoleError(/Search failed/);// the pre-fix Seerr API logs the failure it then swallows
 const library={Items:[{Id:'lib1',Name:'Alpha',Type:'Movie',ProviderIds:{Tmdb:'5'}}]};
 const fetch=url=>url.includes('/JellyfinEnhanced/jellyseerr/search')?Promise.reject(Object.assign(new Error('HTTP 502'),{status:502})):Promise.resolve(library);
 const grid=await adminSearch(h,{library:fetch});
 assert.equal(grid.querySelectorAll('.je-hidden-item-card').length,1);
 assert.match(grid.textContent,/hidden_content_admin_add_seerr_failed/);
});
// A Seerr card stores only a TMDB id, and the library hides by Jellyfin item id: a library title offered as a Seerr
// card stays visible in the user's library after "Hide". Seerr says which item it is, so the card hides that one. Seerr
// does not know every library title (its scan may be behind): with the library search failed, one it has not linked is left out.
test('admin add-items search offers only titles Seerr links to the library, as that library item, when the library search fails',async t=>{
 const h=setup(t);for(const file of ['seerr-status.js','api.js'])h.load(`jellyseerr/${file}`);
 const seerrPage={page:1,totalPages:1,totalResults:2,results:[
  {id:655,mediaType:'tv',name:'Star Trek: The Next Generation',firstAirDate:'1987-09-28',posterPath:'/tng.jpg',mediaInfo:{id:3,status:4,jellyfinMediaId:'646003098f4dc870953118d252d50fb6',jellyfinMediaId4k:null}},
  {id:61923,mediaType:'tv',name:'Star vs. the Forces of Evil',firstAirDate:'2015-01-18',posterPath:'/svtfoe.jpg',mediaInfo:null}]};
 const fetch=url=>url.includes('/JellyfinEnhanced/jellyseerr/search')?Promise.resolve(seerrPage):Promise.reject(Object.assign(new Error('HTTP 500'),{status:500}));
 const grid=await adminSearch(h,{library:fetch});
 assert.match(grid.textContent,/hidden_content_admin_add_failed/);
 assert.deepEqual([...grid.querySelectorAll('.je-hidden-item-name')].map(n=>n.textContent),['Star Trek: The Next Generation']);
 assert.deepEqual([...grid.querySelectorAll('.je-hidden-item-meta')].map(n=>n.textContent.split(' · ').at(-1)),['hidden_content_admin_add_source_library']);
 assert.match(grid.querySelector('img').src,/646003098f4dc870953118d252d50fb6/);
});
test('the kind of a title is said in the language of the page: there, in the panel and in the window that adds titles',async t=>{
 const dutch=JSON.parse(readFileSync(new URL('../../../../Jellyfin.Plugin.JellyfinEnhanced/js/locales/nl.json',import.meta.url)));
 const listed=Object.fromEntries(['Movie','Series','Person'].map(type=>[type,{itemId:type,name:'A name',type}]));
 const h=setup(t,{items:listed,html:'<div id="management"></div>'});h.JE.t=key=>dutch[key]??key;
 const page=h.document.querySelector('#management'),kinds=root=>[...root.querySelectorAll('.je-hidden-item-meta,.je-hidden-group-meta')].map(line=>line.textContent.split(' · ')[0]);
 h.page.renderForCustomTab(page);
 assert.deepEqual(kinds(page),['Film','Serie','Cast / acteurs']);
 // Any card can be hidden; one of a kind without a word in the locales keeps Jellyfin's name for it.
 for(const [type,word] of [['Episode','Aflevering'],['Season','Seizoen'],['BoxSet','Collectie'],['tv','Serie'],['MusicVideo','MusicVideo'],[undefined,'']])
  assert.deepEqual(kinds(h.JE.hiddenContent.createItemCard({itemId:'x',name:'A name',type})),[word],String(type));
 const grid=await adminSearch(h,{library:async()=>({Items:[{Id:'l1',Name:'Alpha',Type:'Movie'},{Id:'l2',Name:'Alphas',Type:'Series'}]}),seerr:async()=>({results:[]})});
 assert.deepEqual(kinds(grid),['Film','Serie']);
});
// Seerr cards used to store their titles HTML-escaped; such stored entries read back as the plain title.
test('a stored HTML-escaped title reads back as the plain title without rewriting the stored entry',t=>{
 const stored={x:{itemId:'',tmdbId:61923,type:'Series',name:'Tom &amp; Jerry&#039;s Lab Day'}};
 const h=setup(t,{items:stored});
 assert.equal(h.api.getAllHiddenItems()[0].name,"Tom & Jerry's Lab Day");
 assert.equal(h.api.filterCalendarEvents([{title:"Tom & Jerry's Lab Day"}]).length,0);
 assert.equal(stored.x.name,'Tom &amp; Jerry&#039;s Lab Day');
});
test('admin add-items search with the Seerr integration off searches only the library and says nothing about Seerr',async t=>{
 const h=setup(t);for(const file of ['seerr-status.js','api.js'])h.load(`jellyseerr/${file}`);
 const urls=[],library={Items:[{Id:'lib1',Name:'Alpha',Type:'Movie',ProviderIds:{Tmdb:'5'}}]};
 // With the integration off the server answers every Seerr route with 503.
 const fetch=url=>{urls.push(url);return url.includes('/JellyfinEnhanced/jellyseerr/')?Promise.reject(Object.assign(new Error('HTTP 503'),{status:503})):Promise.resolve(library);};
 const grid=await adminSearch(h,{library:fetch,seerrEnabled:false});
 assert.equal(grid.querySelectorAll('.je-hidden-item-card').length,1);
 assert.doesNotMatch(grid.textContent,/hidden_content_admin_add_seerr_failed/);
 assert.deepEqual(urls.filter(url=>url.includes('/JellyfinEnhanced/jellyseerr/')),[]);
});
