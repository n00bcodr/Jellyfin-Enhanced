import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import { advance } from '../helpers/runtime/clock.mjs';
import {createHarness,deferred} from '../helpers/harness.mjs';
const files=['styles','data','render-helpers','render-cards','render','actions','init'];
function setup(t,{api=async p=>p.startsWith('/arr/queue')?{items:[]}:{requests:[],items:[]},ajax=async()=>({results:[]}),render=true,realCore=false,realHelpers=false}={}){
 let epoch=0;const resets=new Map(),calls=[],resources=[];
 const h=createHarness({html:'<div id="je-downloads-container"></div>',JE:{internals:{},pluginConfig:{JellyseerrEnabled:true,DownloadsShowHistory:true,DownloadsPageShowIssues:true,DownloadsPageEnabled:true},t:()=>'',escapeHtml:s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),cdn:{selfhst:()=>''},toast:()=>{},session:{getEpoch:()=>epoch,isCurrent:e=>e===epoch,onUserChange:(k,f)=>{resets.set(k,f);return ()=>resets.delete(k);}},helpers:{clearAvatarObjectUrlCache(){},hydrateAvatarImages(){},isAdmin:()=>false,onSidebarRebuilt(){},onNavigate:()=>()=>{}},core:{api:{plugin:async(...args)=>{calls.push(args);return api(...args);}},ui:{injectCss(){},skeletonGridHtml:()=>'',isTvLayout:()=>false},lifecycle:{register:()=>({track:r=>{resources.push(r);return r;},untrack(){}})}}},apiClient:{ajax,getUrl:p=>p,serverAddress:()=> 'http://server'}});
 t.after(()=>h.close());if(realCore){delete h.JE.session;delete h.JE.core.api;h.load('core/session.js');h.load('core/api-client.js');}if(realHelpers){delete h.JE.helpers;delete h.JE.core.lifecycle;for(const f of ['navigation','lifecycle','dom-observer'])h.load('core/'+f+'.js');h.load('enhanced/helpers.js');}for(const f of render?files:['data']){const path='arr/requests/requests-page-'+f+'.js';h.load(path);}
 const P=h.JE.internals.requestsPage;if(!render)P.renderPage=P.renderSection=()=>{};
 return {...h,P,calls,resources,change(){epoch++;resets.forEach(fn=>fn());}};
}
// Exercise the emitted cards and real session/API boundary.
for (const suffix of ['', '/', '/proxy', '/proxy/']) test('service links retain a single separator and proxy prefix: '+suffix,async t=>{
 const h=setup(t,{api:async()=>({movies:{42:{matches:[{instanceUrl:'https://radarr.example'+suffix,urlMappings:'',titleSlug:''}]}},series:{7:{matches:[{instanceUrl:'https://sonarr.example'+suffix,urlMappings:'',titleSlug:'series'}]}}})});
 h.JE.jellyseerrAPI={resolveJellyseerrBaseUrl:()=> 'https://seerr.example'+suffix};
 h.JE.pluginConfig.ArrLinksEnabled=true;h.JE.helpers.isAdmin=()=>true;
 h.P.state.requests=[{id:1,tmdbId:42,type:'movie'},{id:2,tmdbId:43,tvdbId:7,type:'tv'}];h.P.renderPage();
 await new Promise(resolve=>setImmediate(resolve));
 const urls=[...h.document.querySelectorAll('.je-request-external-link')].map(a=>a.href);
 assert.ok(urls.includes('https://seerr.example'+suffix.replace(/\/$/,'')+'/movie/42'));
 assert.ok(urls.includes('https://radarr.example'+suffix.replace(/\/$/,'')+'/movie/42'));
 assert.ok(urls.includes('https://sonarr.example'+suffix.replace(/\/$/,'')+'/series/series'));
});
test('a request card links to the address mapped to the Jellyfin address in use, else to the configured one',async t=>{
 const linkFor=async (urlMappings,serverAddress)=>{
  const h=setup(t,{api:async()=>({movies:{42:{matches:[{instanceUrl:'https://radarr.example/',urlMappings,titleSlug:''}]}}})});
  if(serverAddress!==undefined)h.window.ApiClient.serverAddress=()=>serverAddress;
  h.JE.pluginConfig.ArrLinksEnabled=true;h.JE.helpers.isAdmin=()=>true;
  h.P.state.requests=[{id:1,tmdbId:42,type:'movie'}];h.P.renderPage();
  await new Promise(resolve=>setImmediate(resolve));
  return h.document.querySelector('.je-request-external-link').href;
 };
 assert.equal(await linkFor('http://other|https://other.example\n HTTP://Server// | https://public.example/radarr/ '),'https://public.example/radarr/movie/42');
 assert.equal(await linkFor('http://other|https://other.example'),'https://radarr.example/movie/42');
 assert.equal(await linkFor('http://server|https://a.example|https://b.example'),'https://radarr.example/movie/42','a line that is not a pair is no mapping');
 const origin=createHarness({});t.after(()=>origin.close());
 assert.equal(await linkFor(origin.window.location.origin+'|https://public.example',''),'https://public.example/movie/42','without a server address the page origin counts');
});
for(const switchKind of ['user','server','token','client'])test('DL-R1-002 silent '+switchKind+' replacement rejects old card mutation (real session/API)',async t=>{
 const h=setup(t,{realCore:true});
 const sent=[];
 h.window.fetch=async(url,options)=>{sent.push({url,method:options.method,user:options.headers['X-Jellyfin-User-Id']});return new Response(JSON.stringify(options.method==='POST'?{success:true}:{requests:[{id:5,requestStatus:1,title:'Old server request'}],canApproveRequests:true}),{status:200});};
 await h.P.fetchRequests();h.P.renderPage();
 const btn=h.document.querySelector('.je-request-approve-btn');assert.ok(btn);
 if(switchKind==='user')h.window.ApiClient.getCurrentUserId=()=> 'user-b';
 else if(switchKind==='token')h.window.ApiClient.accessToken=()=> 'different-token';
 else if(switchKind==='client')h.window.ApiClient={...h.window.ApiClient};
 else {h.window.ApiClient.serverId=()=> 'server-b';h.window.ApiClient.serverAddress=()=> 'http://other-server';h.window.ApiClient.getUrl=p=>'http://other-server'+p;}
 await h.P.handleRequestAction(btn,'approve');
 assert.equal(sent.filter(c=>c.method==='POST').length,0);
});
test('DL-R1-003 empty refreshed selection rejects stale visible approval while another lane waits',async t=>{
 const queue=deferred();
 const h=setup(t,{api:async(p,o)=>p.startsWith('/arr/queue')?queue.promise:o?.method==='POST'?{success:true}:{requests:[],items:[],canApproveRequests:false}});
 h.P.state.requests=[{id:5,requestStatus:1,title:'Previously pending'}];h.P.state.canApproveRequests=true;h.P.renderPage();
 // The user is on the button, so the page does not move under it.
 const stale=h.document.querySelector('.je-request-approve-btn');stale.focus();
 const loading=h.P.loadAllData();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.P.state.requests.length,0);assert.equal(h.P.state.canApproveRequests,false);
 assert.ok(stale.isConnected);
 await h.P.handleRequestAction(stale,'approve');
 assert.equal(h.calls.filter(([,o])=>o?.method==='POST').length,0);
 queue.resolve({items:[]});await loading;
});
// Opening the page in-app (Jellyfin's router pushes the route, or Back pops it) must not cancel the load it starts.
test('in-app navigation to the page renders the loaded queue instead of loading placeholders',async t=>{
 const queue={items:[{id:'9001',source:'Sonarr',instanceName:'Sonarr',title:'Mock Signals',subtitle:'S01E02 - Episode 2',tvdbId:90101,seasonNumber:1,episodeNumber:2,status:'downloading',progress:75,totalSize:4294967296,sizeRemaining:1073741824,timeRemaining:'00:12:00'}],errors:[]};
 const h=setup(t,{realHelpers:true,api:async p=>p.startsWith('/arr/queue')?queue:p.startsWith('/arr/history')?{items:[],totalPages:0,visible:true}:{requests:[],totalPages:1,canApproveRequests:false}});
 h.JE.core.ui.skeletonGridHtml=n=>'<div class="je-skeleton-block"></div>'.repeat(n);
 h.document.getElementById('je-downloads-container').remove();
 h.document.body.insertAdjacentHTML('beforeend','<div class="mainAnimatedPages"><div id="indexPage" class="page mainAnimatedPage"></div></div>');
 h.window.history.replaceState({},'','#/home');h.JE.initializeDownloadsPage();
 const settled=async()=>{for(let i=0;i<5;i++)await new Promise(resolve=>setImmediate(resolve));};
 const shown=()=>{const page=h.document.getElementById('je-downloads-page');return {hidden:page.classList.contains('hide'),placeholders:page.querySelectorAll('.je-skeleton-block').length,cards:page.querySelectorAll('.je-download-card').length};};
 h.window.history.pushState({},'','#/downloads');await settled();
 assert.deepEqual(shown(),{hidden:false,placeholders:0,cards:1});
 h.window.history.pushState({},'','#/home');await settled();
 h.window.history.back();
 for(let i=0;i<100 && h.window.location.hash!=='#/downloads';i++)await new Promise(resolve=>setTimeout(resolve,10));
 await settled();assert.equal(h.window.location.hash,'#/downloads');
 assert.deepEqual(shown(),{hidden:false,placeholders:0,cards:1});
});
test('an issue reporter avatar is downloaded with the session through the avatar proxy and shown',async t=>{
 // Jellyfin's ApiClient.getUrl returns an absolute address with the query appended.
 const h=setup(t,{realHelpers:true});const downloads=[];
 h.window.ApiClient.getUrl=(path,query)=>'http://jellyfin.test'+path+(query?'?'+new h.window.URLSearchParams(query):'');
 h.window.fetch=async(url,options)=>{downloads.push({url,auth:options?.headers?.Authorization});return new Response('image');};
 h.window.URL.createObjectURL=()=>'blob:reporter';
 h.P.state.issues=[{id:9,status:1,issueType:1,createdBy:{displayName:'Reporter',avatar:'/avatar/abc'}}];h.P.renderPage();
 for(let i=0;i<10;i++)await new Promise(resolve=>setImmediate(resolve));
 const avatar=h.document.querySelector('.je-issue-card img.je-request-avatar');
 assert.ok(avatar);assert.equal(avatar.getAttribute('src'),'blob:reporter');assert.notEqual(avatar.style.display,'none');
 assert.deepEqual(downloads,[{url:'http://jellyfin.test/JellyfinEnhanced/proxy/avatar?path=%2Favatar%2Fabc',auth:'MediaBrowser Token="test-token"'}]);
});
test('an issue about an item this user cannot open does not lead to it',async t=>{
 const issue=(id,media)=>({id,status:1,issueType:1,media:{tmdbId:id,mediaType:'movie',...media}});
 const h=setup(t,{ajax:async()=>({results:[issue(1,{jellyfinMediaId:'mine'}),issue(2,{jellyfinMediaId:'theirs',jellyfinMediaIdHidden:true}),issue(3,{jellyfinMediaId4k:'theirs',jellyfinMediaId4kHidden:true})]})});
 await h.P.loadAllData();h.P.renderPage();
 assert.deepEqual([...h.document.querySelectorAll('.je-issue-card')].map(card=>card.getAttribute('data-media-id')),['mine',null,null]);
});
test('an issue reporter picture on another host is not loaded',async t=>{
 const h=setup(t);
 for(const avatar of ['https://gravatar.test/b','//gravatar.test/b']){
  h.P.state.issues=[{id:9,status:1,issueType:1,createdBy:{displayName:'Reporter',avatar}}];h.P.renderPage();
  assert.ok(h.document.querySelector('.je-issue-card'));assert.equal(h.document.querySelector('.je-issue-card img.je-request-avatar'),null,avatar);
 }
});
const pending=(id,title)=>({id,title,type:'movie',requestStatus:1,mediaStatus:'Pending'});
function polled(t,lists){
 let round=0;
 const h=setup(t,{api:async p=>p.startsWith('/arr/queue')?{items:[{title:'Queued film',status:'downloading',type:'movie'}]}:p.startsWith('/arr/requests')?{requests:lists[Math.min(round,lists.length-1)],canApproveRequests:true,totalPages:1}:{items:[],requests:[]}});
 const container=h.document.getElementById('je-downloads-container');const changes=[];
 new h.window.MutationObserver(records=>changes.push(...records)).observe(container,{childList:true,subtree:true,attributes:true,characterData:true});
 return {...h,container,changes,async poll(){changes.length=0;await h.P.loadAllData();round++;await new Promise(r=>setImmediate(r));}};
}
test('a poll changes only what is new: nothing when nothing is, one card when a request came',async t=>{
 const h=polled(t,[[pending(501,'First')],[pending(501,'First')],[pending(503,'New'),pending(501,'First')]]);
 await h.poll();const kept=h.container.querySelector('.je-request-card');assert.ok(kept);
 await h.poll();assert.equal(h.changes.length,0,'unchanged data: the page is left as it is');
 await h.poll();
 const added=h.changes.flatMap(record=>[...record.addedNodes]);
 assert.equal(added.length,1,'one card is added');assert.match(added[0].textContent,/New/);
 assert.equal(h.changes.flatMap(record=>[...record.removedNodes]).filter(node=>node.nodeType===1).length,0);
 assert.equal(h.container.querySelectorAll('.je-request-card')[1],kept);
 assert.deepEqual([...h.container.querySelectorAll('.je-request-approve-btn')].map(b=>b.dataset.requestId),['503','501']);
});
test('a poll that redraws the page keeps the search box focused with its text and caret',async t=>{
 const h=polled(t,[[pending(501,'First')],[pending(503,'New'),pending(501,'First')]]);
 await h.poll();h.P.state.downloadsSearchVisible=true;h.P.renderPage();
 const input=h.container.querySelector('.je-downloads-search-input');input.focus();input.value='que';h.P.state.downloadsSearchQuery='que';input.setSelectionRange(2,2);
 await h.poll();
 const now=h.document.activeElement;
 assert.ok(now?.classList.contains('je-downloads-search-input'),'focus stays in the search box');
 assert.equal(now.value,'que');assert.equal(now.selectionStart,2);
});
test('a poll does not move the list under an Approve or Decline button the user is on; a later one draws it',async t=>{
 const h=polled(t,[[pending(501,'First'),pending(502,'Second')],[pending(503,'New'),pending(501,'First'),pending(502,'Second')]]);
 await h.poll();const aimed=h.container.querySelector('.je-request-approve-btn[data-request-id="501"]');aimed.focus();
 await h.poll();
 assert.equal(h.container.querySelector('.je-request-approve-btn[data-request-id="501"]'),aimed,'the button the user is on is still there');
 assert.deepEqual([...h.container.querySelectorAll('.je-request-approve-btn')].map(b=>b.dataset.requestId),['501','502']);
 aimed.blur();await h.poll();
 assert.deepEqual([...h.container.querySelectorAll('.je-request-approve-btn')].map(b=>b.dataset.requestId),['503','501','502']);
});
// A poll reads the list again while the old cards and their buttons are on screen: those must keep working.
const turn=()=>new Promise(resolve=>setImmediate(resolve));
/** The page with one pending request drawn, and a poll whose requests read is held until `list.resolve`. */
async function polling(t,extra={}){
 const list=deferred();let reads=0;const sent=[];
 const h=setup(t,{api:async(p,o)=>{
  if(o?.method){sent.push([o.method,p]);return {success:true};}
  if(p.startsWith('/arr/queue'))return {items:[]};
  if(p.startsWith('/arr/requests')&&++reads===2)return list.promise;
  if(p.endsWith('/options'))return {type:'movie',tags:[]};
  return {items:[],requests:[{...pending(501,'First'),canRemove:true},pending(502,'Second')],canApproveRequests:true,totalPages:1};
 },...extra});
 h.JE.t=key=>key;const toasts=[];h.JE.toast=text=>toasts.push(text);
 await h.P.loadAllData();
 const poll=h.P.loadAllData();await turn();
 return {...h,list,poll,sent,toasts,button:kind=>h.document.querySelector(`.je-request-${kind}-btn[data-request-id="501"]`)};
}
for(const action of ['approve','decline'])test(`${action} pressed while a poll reads the list is sent, once`,async t=>{
 const h=await polling(t);
 h.button(action).click();await turn();
 assert.deepEqual(h.sent,[['POST',`/arr/requests/501/${action}`]]);
 h.list.resolve({requests:[],canApproveRequests:true});await h.poll;await turn();
});
test('after an approval that request has no other decision any more, while the list is read again',async t=>{
 const h=await polling(t);const again=deferred();const api=h.JE.core.api.plugin;
 h.button('approve').click();
 h.JE.core.api.plugin=(p,o)=>p.startsWith('/arr/requests?')?again.promise:api(p,o);
 assert.equal(h.button('decline'),null);await turn();
 assert.deepEqual(h.sent,[['POST','/arr/requests/501/approve']]);
 h.document.querySelector('.je-request-decline-btn[data-request-id="502"]').click();await turn();
 assert.deepEqual(h.sent[1],['POST','/arr/requests/502/decline'],'another request can still be decided');
 again.resolve({requests:[],canApproveRequests:true});h.list.resolve({requests:[]});await h.poll;await turn();
});
test('a removal confirmed while a poll reads the list is sent',async t=>{
 const h=await polling(t);h.window.confirm=()=>true;
 h.button('remove').click();await turn();
 assert.deepEqual(h.sent,[['DELETE','/arr/requests/501']]);
 h.list.resolve({requests:[]});await h.poll;await turn();
});
test('a removal confirmed after the request left the list says that it was not done',async t=>{
 const h=await polling(t);let answer;h.window.Dashboard={confirm:(_text,_title,done)=>{answer=done;}};
 h.button('remove').click();await turn();
 h.list.resolve({requests:[pending(502,'Second')],canApproveRequests:true,totalPages:1});await h.poll;
 answer(true);await turn();
 assert.deepEqual(h.sent,[]);assert.deepEqual(h.toasts,['requests_remove_request_failed']);
});
test('a stale Approve button says that the request was not approved',async t=>{
 const h=await polling(t);const stale=h.button('approve');stale.focus();
 h.list.resolve({requests:[pending(502,'Second')],canApproveRequests:true,totalPages:1});await h.poll;
 assert.ok(stale.isConnected,'the list does not move under the focused button');
 stale.click();await turn();
 assert.deepEqual(h.sent,[]);assert.deepEqual(h.toasts,['requests_approve_failed']);
});
test('an older read that ends late does not drop the redraw that waits until a button is left',async t=>{
 const h=await polling(t);const api=h.JE.core.api.plugin;h.button('approve').focus();
 h.JE.core.api.plugin=(p,o)=>p.startsWith('/arr/requests?')?Promise.resolve({requests:[pending(503,'Third'),pending(501,'First')],canApproveRequests:true,totalPages:1}):api(p,o);
 const shown=()=>[...h.document.querySelectorAll('.je-request-approve-btn')].map(b=>b.dataset.requestId);
 await h.P.loadAllData();assert.deepEqual(shown(),['501','502'],'the list does not move under the focused button');
 h.list.resolve({requests:[]});await h.poll;
 await advance(30000);assert.deepEqual(shown(),['501','502'],'nor half a minute later');
 h.button('approve').blur();await advance(1100);
 assert.deepEqual(shown(),['503','501']);
});
test('a list that came while a button was rested on for minutes is there once that is left',async t=>{
 const h=await polling(t);h.button('approve').focus();
 const shown=()=>[...h.document.querySelectorAll('.je-request-approve-btn')].map(b=>b.dataset.requestId);
 h.list.resolve({requests:[pending(503,'Third'),pending(501,'First')],canApproveRequests:true,totalPages:1});await h.poll;
 await advance(180000);assert.deepEqual(shown(),['501','502'],'the list does not move under the focused button');
 h.button('decline').focus();await advance(180000);assert.deepEqual(shown(),['501','502'],'nor under the next one');
 h.button('decline').blur();await advance(1100);
 assert.deepEqual(shown(),['503','501']);
});
test('on a phone, which says nothing when a touched button loses its mark, the next touch brings the list that waited',async t=>{
 const h=await polling(t);let marked=true;
 const look=h.document.querySelector.bind(h.document);h.document.querySelector=selector=>marked&&/:hover/.test(selector)?h.button('approve'):look(selector);
 const shown=()=>[...h.document.querySelectorAll('.je-request-approve-btn')].map(b=>b.dataset.requestId);
 h.list.resolve({requests:[pending(503,'Third'),pending(501,'First')],canApproveRequests:true,totalPages:1});await h.poll;
 await advance(180000);marked=false;await advance(180000);assert.deepEqual(shown(),['501','502'],'nothing says that the mark is gone');
 h.document.body.dispatchEvent(new h.window.Event('pointerdown',{bubbles:true}));await advance(1100);
 assert.deepEqual(shown(),['503','501']);
});
test('a phone whose pressed button keeps its mark however long shows the new list once the press is over',async t=>{
 const h=await polling(t);const approve=h.button('approve');
 const look=h.document.querySelector.bind(h.document);h.document.querySelector=selector=>/:hover/.test(selector)?approve:look(selector);
 const shown=()=>[...h.document.querySelectorAll('.je-request-approve-btn')].map(b=>b.dataset.requestId);
 approve.dispatchEvent(Object.assign(new h.window.Event('pointerdown',{bubbles:true}),{pointerType:'touch'}));
 h.list.resolve({requests:[pending(503,'Third'),pending(502,'Second')],canApproveRequests:true,totalPages:1});await h.poll;
 await advance(1000);assert.deepEqual(shown(),['501','502'],'not under the finger');
 await advance(3000);assert.deepEqual(shown(),['503','502']);
 // A mouse at the same screen does rest on a button, also one that was there before the finger and only moves within it.
 h.window.dispatchEvent(Object.assign(new h.window.Event('pointermove'),{pointerType:'mouse'}));
 h.JE.core.api.plugin=async path=>path.startsWith('/arr/requests?')?{requests:[pending(504,'Fourth')],canApproveRequests:true,totalPages:1}:{items:[]};
 await h.P.loadAllData();await advance(3000);assert.deepEqual(shown(),['503','502']);
});
test('a button that was pressed with the mouse and keeps the focus does not hold the list back once the pointer has left it',async t=>{
 const h=await polling(t);let pointed=true;const approve=h.button('approve');
 const look=h.document.querySelector.bind(h.document);h.document.querySelector=selector=>pointed&&/:hover/.test(selector)?approve:look(selector);
 const shown=()=>[...h.document.querySelectorAll('.je-request-approve-btn')].map(b=>b.dataset.requestId);
 const input=(type,init)=>approve.dispatchEvent(Object.assign(new h.window.Event(type,{bubbles:true}),init));
 h.list.resolve({requests:[pending(503,'Third'),pending(502,'Second')],canApproveRequests:true,totalPages:1});await h.poll;
 input('pointerdown');approve.focus();approve.click();await turn();
 assert.deepEqual(h.toasts,['requests_approve_failed'],'decided elsewhere');assert.deepEqual(shown(),['501','502'],'the pointer is still on it');
 for(const key of ['Escape','Enter','Control','PageDown'])input('keydown',{key});
 input('keydown',{key:'Tab',ctrlKey:true});pointed=false;await advance(1100);
 assert.deepEqual(shown(),['503','502']);
 // Who comes to a button by the keyboard rests on it.
 h.document.body.dispatchEvent(Object.assign(new h.window.Event('keydown',{bubbles:true}),{key:'Tab'}));h.document.querySelector('.je-request-approve-btn').focus();
 h.JE.core.api.plugin=async path=>path.startsWith('/arr/requests?')?{requests:[pending(504,'Fourth')],canApproveRequests:true,totalPages:1}:{items:[]};
 await h.P.loadAllData();await advance(3000);assert.deepEqual(shown(),['503','502']);
});
test('coming back to the browser tab or resizing the window leaves cards still under a pointed Approve button until it is left',async t=>{
 let list=[pending(501,'First'),pending(502,'Second')],columns='340px 340px 340px',hidden=true,pointed=false;
 const h=setup(t,{api:async p=>p.startsWith('/arr/requests')?{requests:list,canApproveRequests:true,totalPages:1}:{items:[],totalPages:1,visible:true}});
 h.document.getElementById('je-downloads-container').getClientRects=()=>[{}];
 Object.defineProperty(h.document,'hidden',{get:()=>hidden,configurable:true});
 h.window.getComputedStyle=()=>({gridTemplateColumns:columns});
 const look=h.document.querySelector.bind(h.document);
 h.document.querySelector=selector=>pointed&&/:hover/.test(selector)?look('.je-request-approve-btn[data-request-id="501"]'):look(selector);
 const shown=()=>[...h.document.querySelectorAll('.je-request-approve-btn')].map(b=>b.dataset.requestId);
 await h.P.loadAllData();assert.deepEqual(shown(),['501','502']);
 // Coming back to the tab while the pointer rests on Approve holds the new card back until the pointer leaves.
 list=[pending(503,'New'),pending(501,'First'),pending(502,'Second')];pointed=true;hidden=false;
 h.document.dispatchEvent(new h.window.Event('visibilitychange'));await advance(100);
 assert.deepEqual(shown(),['501','502'],'coming back to the tab does not move cards under Approve');
 pointed=false;await advance(1100);
 assert.deepEqual(shown(),['503','501','502'],'the new card appears once the pointer leaves');
 // A window resize across a column boundary holds the redraw the same way.
 list=[pending(504,'Resized'),pending(503,'New'),pending(501,'First'),pending(502,'Second')];pointed=true;
 columns='340px 340px 340px 340px 340px';h.window.dispatchEvent(new h.window.Event('resize'));await advance(300);
 assert.deepEqual(shown(),['503','501','502'],'resizing does not move cards under Approve');
 pointed=false;await advance(1100);
 assert.deepEqual(shown(),['504','503','501','502'],'the resized list appears once the pointer leaves');
 // Without a pointer on a button, coming back to the tab draws at once.
 hidden=true;await h.P.loadAllData();
 list=[pending(505,'AtOnce'),pending(504,'Resized'),pending(503,'New'),pending(501,'First'),pending(502,'Second')];
 hidden=false;h.document.dispatchEvent(new h.window.Event('visibilitychange'));await advance(100);
 assert.deepEqual(shown(),['505','504','503','501','502']);
});
test('pressing Next onto a page known ahead leaves cards still under a pointed Approve button until it is left',async t=>{
 let page1=[pending(501,'Page1First')],page2=[pending(601,'Page2First'),pending(602,'Page2Second')],holdPage2=null;
 const h=setup(t,{api:async p=>{
  if(!p.startsWith('/arr/requests'))return {items:[],totalPages:1,visible:true};
  const skip=Number(new URL(p,'http://test').searchParams.get('skip')||0);
  if(skip===0)return {requests:page1,canApproveRequests:true,totalPages:2};
  return holdPage2?holdPage2.promise:{requests:page2,canApproveRequests:true,totalPages:2};
 }});
 let pointed=false;
 const look=h.document.querySelector.bind(h.document);
 h.document.querySelector=selector=>pointed&&/:hover/.test(selector)?look('.je-request-approve-btn[data-request-id="601"]'):look(selector);
 const shown=()=>[...h.document.querySelectorAll('.je-request-approve-btn')].map(b=>b.dataset.requestId);
 await h.P.loadAllData();await advance(100);
 assert.deepEqual(shown(),['501']);
 // After the prepared answer expires (10 s), page 2 still draws at once from known answers while a fresh read goes out.
 await advance(11000);
 holdPage2=deferred();
 h.document.querySelector('[data-action="requests-next"]').click();await turn();
 assert.deepEqual(shown(),['601','602'],'page 2 is drawn at once with live buttons from the answer read ahead');
 pointed=true;
 holdPage2.resolve({requests:[pending(600,'ShiftedIn'),pending(601,'Page2First'),pending(602,'Page2Second')],canApproveRequests:true,totalPages:2});
 await advance(100);
 assert.deepEqual(shown(),['601','602'],'the fresh answer for page 2 does not move cards under Approve');
 pointed=false;await advance(1100);
 assert.deepEqual(shown(),['600','601','602'],'the new card appears once the pointer leaves');
 // Without a pointer on a button, choosing a page draws the fresh answer at once.
 page1=[pending(500,'BackAtOnce'),pending(501,'Page1First')];holdPage2=null;
 h.document.querySelector('[data-action="requests-prev"]').click();await advance(100);
 assert.deepEqual(shown(),['500','501']);
});
test('with issues switched off, a following poll does not draw a held list under a pointed Approve button until it is left',async t=>{
 let list=[pending(501,'First'),pending(502,'Second')],fail=false,pointed=false;
 const h=setup(t,{api:async p=>{
  if(!p.startsWith('/arr/requests'))return {items:[],totalPages:1,visible:true};
  if(fail)throw new Error('offline');
  return {requests:list,canApproveRequests:true,totalPages:1};
 }});
 h.JE.pluginConfig.DownloadsPageShowIssues=false;
 const look=h.document.querySelector.bind(h.document);
 h.document.querySelector=selector=>pointed&&/:hover/.test(selector)?look('.je-request-approve-btn[data-request-id="501"]'):look(selector);
 const shown=()=>[...h.document.querySelectorAll('.je-request-approve-btn')].map(b=>b.dataset.requestId);
 await h.P.loadAllData();assert.deepEqual(shown(),['501','502']);
 assert.equal(h.P.state.unread.has('issues'),true);
 // Poll 1 brings a new request while Approve is pointed at; Poll 2 starts and answers while it is still pointed at.
 pointed=true;list=[pending(503,'New'),pending(501,'First'),pending(502,'Second')];
 await h.P.loadAllData();assert.deepEqual(shown(),['501','502'],'first poll holds the new card under Approve');
 await h.P.loadAllData();assert.deepEqual(shown(),['501','502'],'the next poll does not draw the held list under Approve');
 // A failing poll afterwards keeps the held redraw alive as well.
 fail=true;h.expectConsoleError('Requests Page: Failed to fetch requests:');
 await h.P.loadAllData();assert.deepEqual(shown(),['501','502']);
 pointed=false;await advance(1100);
 assert.deepEqual(shown(),['503','501','502'],'the new card appears once the pointer leaves');
});
test('an outdated visit redraws at once even while a pointer rests on Approve',async t=>{
 let hold=null,pointed=false;
 const h=setup(t,{api:async p=>{
  if(!p.startsWith('/arr/requests'))return {items:[],totalPages:1,visible:true};
  return hold?hold.promise:{requests:[pending(501,'First'),pending(502,'Second')],canApproveRequests:true,totalPages:1};
 }});
 const look=h.document.querySelector.bind(h.document);
 h.document.querySelector=selector=>pointed&&/:hover/.test(selector)?look('.je-request-approve-btn[data-request-id="501"]'):look(selector);
 const shown=()=>[...h.document.querySelectorAll('.je-request-approve-btn')].map(b=>b.dataset.requestId);
 await h.P.loadAllData();assert.deepEqual(shown(),['501','502']);
 pointed=true;h.window.dispatchEvent(new h.window.Event('je:spoiler-state-changed'));
 hold=deferred();const first=h.P.loadAllData();await turn();
 assert.deepEqual(shown(),[],'outdated lists clear from the screen at once even under Approve');
 hold.resolve({requests:[pending(501,'First')],canApproveRequests:true,totalPages:1});await first;
 assert.deepEqual(shown(),['501']);
 // Also when beginVisit() runs just before loadAllData(), as on opening the page.
 pointed=true;h.window.dispatchEvent(new h.window.Event('je:spoiler-state-changed'));
 hold=deferred();h.P.beginVisit();const second=h.P.loadAllData();await turn();
 assert.deepEqual(shown(),[],'outdated lists cleared by beginVisit() redraw at once');
 hold.resolve({requests:[pending(501,'First')],canApproveRequests:true,totalPages:1});await second;
 assert.deepEqual(shown(),['501']);
 // Another account signing in via session onUserChange also clears the previous user's cards at once under Approve.
 const custom=h.document.createElement('div');h.document.body.append(custom);
 h.P.renderPage(custom);
 assert.deepEqual([...custom.querySelectorAll('.je-request-approve-btn')].map(b=>b.dataset.requestId),['501']);
 pointed=true;h.change();
 hold=deferred();const switched=h.P.loadAllData();await turn();
 assert.deepEqual([...custom.querySelectorAll('.je-request-approve-btn')].map(b=>b.dataset.requestId),[],'previous account cards clear at once after onUserChange even under Approve');
 hold.resolve({requests:[pending(509,'NextUser')],canApproveRequests:true,totalPages:1});await switched;
 assert.deepEqual([...custom.querySelectorAll('.je-request-approve-btn')].map(b=>b.dataset.requestId),['509']);
});
// A page can lose its last card: the total shrank, or everything on it is hidden.
const LISTS={requests:['.je-requests-section','No requests found'],issues:['.je-issues-section','No issues found'],history:['.je-history-section','No history found']};
/** The page over a server holding `total.pages` pages of one card; pages past the end are empty. */
function paged(t,total,cards=()=>true){
 const asked={requests:[],issues:[],history:[]};
 const answer=(list,take,skip)=>{const page=Number(skip)/Number(take)+1;asked[list].push(page);return page<=total.pages&&cards(page)?[{id:page,title:'Page '+page,type:'movie'}]:[];};
 const h=setup(t,{
  api:async p=>{const q=new URL(p,'http://test').searchParams;
   if(p.startsWith('/arr/requests'))return {requests:answer('requests',q.get('take'),q.get('skip')),totalPages:total.pages};
   if(p.startsWith('/arr/history'))return {items:answer('history',q.get('take'),q.get('skip')),totalPages:total.pages,visible:true};
   return {items:[]};},
  ajax:async o=>{const q=new URL(o.url,'http://test').searchParams;return {results:answer('issues',q.get('take'),q.get('skip')),pageInfo:{pages:total.pages}};},
 });
 h.window.ApiClient.getUrl=(path,query)=>path+(query?'?'+new h.window.URLSearchParams(query):'');
 return {asked,...h};
}
for(const [list,[section]] of Object.entries(LISTS))test(`${list}: a page past the end goes to the last one, asking once more`,async t=>{
 const total={pages:3};const h=paged(t,total);
 h.P.state[list+'Page']=1;await h.P.loadAllData();h.P.state[list+'Page']=3;await h.P.loadAllData();
 total.pages=2;h.asked[list].length=0;await h.P.loadAllData();
 assert.deepEqual(h.asked[list],[3,2]);
 const text=h.document.querySelector(section).textContent;
 assert.match(text,/2 \/ 2/);assert.ok(h.document.querySelector(section+' .je-downloads-grid').children.length===1);
 // An empty list is page 1 and is not asked for again and again.
 total.pages=0;h.asked[list].length=0;await h.P.loadAllData();
 assert.deepEqual(h.asked[list],[2,1]);assert.equal(h.document.querySelector(section+' .je-pagination'),null);
});
for(const [list,[section,empty]] of Object.entries(LISTS))test(`${list}: an empty page between others keeps its page buttons`,async t=>{
 const h=paged(t,{pages:3},page=>page!==2);
 await h.P.loadAllData();h.P.state[list+'Page']=2;await h.P.loadAllData();
 const box=h.document.querySelector(section);
 assert.ok(box.textContent.includes(empty));assert.match(box.querySelector('.je-pagination').textContent,/2 \/ 3/);
 box.querySelector(`[data-action="${list}-next"]`).click();await turn();await turn();
 assert.match(h.document.querySelector(section+' .je-pagination').textContent,/3 \/ 3/);
});
test('Next leads past an empty page when the grid has other columns than the estimate',async t=>{
 const h=paged(t,{pages:3},page=>page!==2);h.window.getComputedStyle=()=>({gridTemplateColumns:'1px 1px 1px 1px 1px'});
 await h.P.loadAllData();await h.P.loadAllData();
 for(const page of [2,3]){
  h.document.querySelector('[data-action="requests-next"]').click();await turn();await turn();
  assert.match(h.document.querySelector('.je-requests-section .je-pagination').textContent,new RegExp(page+' / 3'));
 }
});
test('a list read while its page is hidden asks for the size the open page will: a hidden grid has no columns to count',async t=>{
 const h=paged(t,{pages:3});const takes=[];const api=h.JE.core.api.plugin;
 h.JE.core.api.plugin=(p,o)=>{const take=new URL(p,'http://test').searchParams.get('take');if(p.startsWith('/arr/requests'))takes.push(Number(take));return api(p,o);};
 h.window.getComputedStyle=()=>({gridTemplateColumns:'340px 340px 340px 340px 340px'});await h.P.loadAllData();await h.P.loadAllData();
 h.window.getComputedStyle=()=>({gridTemplateColumns:'repeat(auto-fill, minmax(340px, 1fr))'});await h.P.loadAllData();
 h.window.getComputedStyle=()=>({gridTemplateColumns:'none'});await h.P.loadAllData();
 assert.deepEqual(takes.slice(-3),[20,20,20],String(takes));
});
test('requests that Hidden Content hides leave the page buttons',async t=>{
 const h=paged(t,{pages:2});h.JE.hiddenContent={filterRequestItems:()=>[],filterCalendarEvents:events=>events};
 await h.P.loadAllData();
 assert.match(h.document.querySelector('.je-requests-section .je-pagination').textContent,/1 \/ 2/);
});
test('a window however wide asks for at most what each list may send',async t=>{
 const h=paged(t,{pages:1});const takes=[];const api=h.JE.core.api.plugin;
 h.JE.core.api.plugin=(p,o)=>{const take=new URL(p,'http://test').searchParams.get('take');if(take)takes.push([p.split('?')[0],Number(take)]);return api(p,o);};
 h.window.innerWidth=1e6;await h.P.loadAllData();
 assert.deepEqual(takes,[['/arr/requests',200],['/arr/history',48]]);
});
// The outcome of a write: what the page says, and what it does with the list and the button (docs/rewrite/seerr-proxy-outcomes.md).
const http=(status,responseJSON)=>Object.assign(new Error('HTTP '+status),{status,responseJSON});
const OUTCOMES=[
 ['the server does not know',http(502,{requestOutcome:'unknown'}),true],
 ['nobody answered in time',Object.assign(new Error('timed out'),{name:'AbortError'}),true],
 ['a proxy answered',http(504),true],
 ['nothing was sent',http(502,{requestOutcome:'not_sent'}),false],
 ['Seerr refused',http(409,{requestOutcome:'rejected'}),false],
];
for(const action of ['approve','decline'])for(const [name,error,unknown] of OUTCOMES)test(`${action}, ${name}: ${unknown?'the outcome is unknown and the list is read again':'it failed'}`,async t=>{
 let reads=0;const options=[];
 const h=setup(t,{api:async(p,o)=>{if(o?.method){options.push(o);throw error;}reads++;return {requests:[pending(501,'First')],canApproveRequests:true,totalPages:1};}});
 h.JE.t=key=>key;const toasts=[];h.JE.toast=text=>toasts.push(text);h.expectConsoleError(`Failed to ${action} request 501:`);
 await h.P.fetchRequests();h.P.renderPage();reads=0;
 const button=()=>h.document.querySelector(`.je-request-${action}-btn`);
 button().click();for(let i=0;i<5;i++)await turn();
 assert.deepEqual(toasts,[unknown?'requests_action_outcome_unknown':`requests_${action}_failed`]);
 assert.equal(reads,unknown?1:0);assert.equal(options.length,1,'never sent again on its own');
 assert.equal(button().disabled,false);assert.equal(button().querySelector('.material-icons').textContent,action==='approve'?'check':'close');
});
test('the page waits longer for an action than the server takes at most',async t=>{
 const source=readFileSync(new URL('../../../Jellyfin.Plugin.JellyfinEnhanced/Features/Downloads/Services/SeerrRequestActions.cs',import.meta.url),'utf8');
 const seconds=name=>Number(source.match(new RegExp(name+' = TimeSpan\\.FromSeconds\\((\\d+)\\);'))[1]);
 assert.match(source,/LongestAction = StartWithin \+ \(2 \* AnswerWithin\);/);
 const longest=(seconds('StartWithin')+2*seconds('AnswerWithin'))*1000;
 const waits=[];const h=setup(t,{api:async(_p,o)=>{if(o?.method)waits.push(o.timeoutMs);return {requests:[{...pending(501,'First'),canRemove:true}],canApproveRequests:true,totalPages:1};}});
 h.window.confirm=()=>true;
 for(const kind of ['approve','decline','remove']){await h.P.fetchRequests();h.P.renderPage();h.document.querySelector(`.je-request-${kind}-btn`).click();for(let i=0;i<5;i++)await turn();}
 assert.equal(waits.length,3);
 for(const wait of waits)assert.ok(wait>=longest+5000,`${wait} ms for an action of up to ${longest} ms`);
});
test('a failed approval is reported even when a poll has redrawn the list meanwhile',async t=>{
 const h=await polling(t);const answer=deferred();const api=h.JE.core.api.plugin;h.expectConsoleError('Failed to approve request 501:');
 h.JE.core.api.plugin=(p,o)=>o?.method==='POST'?answer.promise:api(p,o);
 h.button('approve').click();await turn();
 h.list.resolve({requests:[pending(503,'New'),pending(501,'First')],canApproveRequests:true,totalPages:1});await h.poll;await turn();
 assert.ok(h.document.querySelector('.je-request-approve-btn[data-request-id="503"]'),'the poll is drawn');assert.equal(h.button('approve'),null,'and this one is still approved');
 answer.reject(http(409,{requestOutcome:'rejected'}));for(let i=0;i<5;i++)await turn();
 assert.deepEqual(h.toasts,['requests_approve_failed']);assert.equal(h.button('approve').disabled,false);
});
// An instance that is down takes its rows out of the count: the page the user is on is not past the end.
test('history: an outage on page 3 keeps page 3, says so and shows it again afterwards',async t=>{
 const total={pages:3};let down=false;const h=paged(t,total);const api=h.JE.core.api.plugin;
 h.JE.core.api.plugin=async(p,o)=>down&&p.startsWith('/arr/history')?{items:[],totalPages:0,visible:true,errors:[{source:'Radarr',instanceName:'Main',reason:'HTTP 500'}]}:api(p,o);
 await h.P.loadAllData();h.P.state.historyPage=3;await h.P.loadAllData();
 down=true;await h.P.loadAllData();
 const section=()=>h.document.querySelector('.je-history-section');
 assert.equal(h.P.state.historyPage,3);assert.match(section().textContent,/Unable to load history/);
 assert.match(section().querySelector('.je-pagination').textContent,/3 \/ 3/,'the way back stays');
 down=false;await h.P.loadAllData();
 assert.equal(h.P.state.historyPage,3);assert.match(section().textContent,/Page 3/);
});
test('an empty queue and history say that titles could not be checked against the parental limits',async t=>{
 const errors=[{source:'Seerr',instanceName:'Seerr',reason:'some titles could not be checked',code:'titles_unchecked'}];
 const h=setup(t,{api:async p=>p.startsWith('/arr/queue')?{items:[],errors}:p.startsWith('/arr/history')?{items:[],totalPages:0,visible:true,errors}:{requests:[],totalPages:1}});
 const toasts=[];h.JE.toast=text=>toasts.push(text);
 await h.P.loadAllData();
 const text=h.document.getElementById('je-downloads-container').textContent;
 assert.equal(text.match(/Some titles are hidden because/g)?.length,2,text);
 assert.doesNotMatch(text,/No active downloads|No history found|Unable to load/);
 assert.equal(toasts.length,1);assert.match(toasts[0],/^Some titles are hidden/);
});
// The server tells nobody but an administrator which Sonarr or Radarr failed and why.
test('who is not told why a download service failed reads one sentence, once',async t=>{
 const errors=[{reason:'not for you',code:'sources_unavailable'}],items=[{id:1,title:'Film',source:'Radarr',status:'downloading',progress:5}];let rows=items;
 const h=setup(t,{api:async p=>p.startsWith('/arr/queue')?{items:rows,errors}:p.startsWith('/arr/history')?{items:[],totalPages:0,visible:true,errors}:{requests:[],totalPages:1}});
 const toasts=[];h.JE.toast=text=>toasts.push(text);
 await h.P.loadAllData();await h.P.loadAllData();
 assert.deepEqual(toasts,["Some downloads can't be shown right now. Your administrator can see why."].map(text=>h.JE.escapeHtml(text)));
 rows=[];await h.P.loadAllData();
 const text=h.document.getElementById('je-downloads-container').textContent;
 assert.match(text,/Unable to load downloads/);assert.match(text,/Unable to load history/);
 assert.doesNotMatch(text,/not for you|undefined|unknown|No active downloads/);assert.equal(toasts.length,1);
});
// A read made after an action shows what became of the request: neither it nor a later one may be answered by a poll that
// left before the action. The real session and API client decide which reads are shared.
const LISTED=(...rows)=>({requests:rows,canApproveRequests:true,totalPages:1});
const row=(id,requestStatus=1)=>({...pending(id,'Film '+id),requestStatus,canRemove:true});
/** The page with request 501 drawn and a poll whose list read is out and unanswered. `act` answers the write. */
async function overWire(t,act){
 const h=setup(t,{realCore:true});h.JE.t=key=>key;const toasts=[];h.JE.toast=text=>toasts.push(text);h.window.confirm=()=>true;
 const reads=[],writes=[];let hold=false;
 h.window.fetch=(url,options)=>{
  const json=(body,status=200)=>new Response(JSON.stringify(body),{status});
  if(options.method!=='GET'){writes.push([options.method,url]);return act(json);}
  if(!url.includes('/arr/requests?'))return Promise.resolve(json({items:[],results:[]}));
  if(!hold)return Promise.resolve(json(LISTED(row(501))));
  const read={url,...deferred()};reads.push(read);return read.promise.then(body=>json(body));
 };
 const settle=async()=>{for(let i=0;i<12;i++)await turn();};
 await h.P.loadAllData();hold=true;
 const poll=h.P.loadAllData();await settle();assert.equal(reads.length,1,'the poll is out');
 return {...h,toasts,reads,writes,poll,settle,button:kind=>h.document.querySelector(`.je-request-${kind}-btn[data-request-id="501"]`)};
}
const ENDINGS={
 approve:['approve',async json=>json({success:true}),LISTED(row(501,2)),h=>assert.equal(h.P.state.requests[0].requestStatus,2)],
 decline:['decline',async json=>json({success:true}),LISTED(row(501,3)),h=>assert.equal(h.P.state.requests[0].requestStatus,3)],
 remove:['remove',async json=>json({success:true}),LISTED(),h=>assert.equal(h.P.state.requests.length,0)],
 'approve with an unknown outcome':['approve',async json=>json({requestOutcome:'unknown'},502),LISTED(row(501,2)),h=>{
  assert.equal(h.P.state.requests[0].requestStatus,2);assert.deepEqual(h.toasts,['requests_action_outcome_unknown']);}],
 'remove with an unknown outcome':['remove',async json=>json({requestOutcome:'unknown'},502),LISTED(),h=>{
  assert.equal(h.P.state.requests.length,0);assert.deepEqual(h.toasts,['requests_action_outcome_unknown']);}],
};
for(const [name,[kind,act,after,check]] of Object.entries(ENDINGS))test(`${name}: the list is read anew and an earlier poll changes nothing afterwards`,async t=>{
 const h=await overWire(t,act);if(name.includes('unknown'))h.expectConsoleError(/Failed to (approve|remove) request 501:/);
 h.button(kind).click();await h.settle();
 assert.equal(h.writes.length,1);assert.equal(h.reads.length,2,'the read after the action is a request of its own');
 h.reads[1].resolve(after);await h.settle();check(h);
 // The next poll, while the first one is still out.
 const next=h.P.loadAllData();await h.settle();
 assert.equal(h.reads.length,3,'a later poll does not wait for the answer of the first one');
 h.reads[0].resolve(LISTED(row(501)));await h.settle();check(h);
 h.reads[2].resolve(after);await Promise.all([h.poll,next]);check(h);
 assert.equal(h.writes.length,1);
});
test('the page read when the last card of a page was removed is read anew too',async t=>{
 const h=await overWire(t,async json=>json({success:true}));
 // The first poll asks for page 1; the user then goes to page 2 and removes its only request.
 h.P.state.requestsPage=2;const second=h.P.fetchRequests();await h.settle();
 h.reads[1].resolve({...LISTED(row(501)),totalPages:2});await second;h.P.renderPage();
 h.button('remove').click();await h.settle();
 assert.equal(h.reads.length,3);h.reads[2].resolve(LISTED());await h.settle();
 assert.equal(h.reads.length,4,'page 1 is asked for again, not taken from the poll');
 assert.equal(h.reads[3].url,h.reads[0].url);
 h.reads[3].resolve(LISTED(row(777)));await h.settle();h.reads[0].resolve(LISTED(row(501)));await h.poll;await h.settle();
 assert.deepEqual([...h.P.state.requests].map(item=>item.id),[777]);
});
// An answer that is no list is a failure, not an empty list.
for(const [what,answer] of Object.entries({'an empty body':{},'no list':{results:'none'}}))test(`issues: ${what} is not shown as no issues`,async t=>{
 const h=setup(t,{ajax:async()=>answer});h.JE.t=key=>key;h.expectConsoleError(/Failed to fetch issues/);
 await h.P.loadAllData();assert.equal(h.P.state.issuesError,true);
 assert.doesNotMatch(h.document.querySelector('.je-issues-section').textContent,/No issues found|jellyseerr_no_issues_yet/);
});
for (const [details,backdrop] of [[{backdropPath:'/back.jpg'},'https://image.tmdb.org/t/p/w1280/back.jpg'],[{},null]]) test('the issue dialog opens with the backdrop of its title: '+backdrop,async t=>{
 const opened=[],h=setup(t,{ajax:async({url})=>/\/issue\b/.test(url)?{results:[{id:2,issueType:1,status:2,media:{mediaType:'movie',tmdbId:42}}],pageInfo:{pages:1}}:{id:42,title:'Film',...details}});
 h.JE.jellyseerrIssueReporter={showReportModal:(...args)=>opened.push(args)};
 await h.P.fetchIssues();h.P.state.isLoading=false;h.P.renderPage();
 h.document.querySelector('.je-issue-view-btn').click();
 assert.deepEqual(opened,[['42','Film','movie',backdrop,null]]);
});
