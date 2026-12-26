import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness} from '../../helpers/harness.mjs';

// The pending-approval count on the Requests tab (#1181): only for approvers, for the native tab and the
// Custom Tabs one alike, hidden at zero, kept as it was when the server cannot say.
const TAB_HTML=`<div class="emby-tabs-slider"><button class="emby-tab-button" data-index="0"><div class="emby-button-foreground">Home</div></button>
<button id="je-native-tab-btn-requests" class="emby-tab-button" data-index="2"><div class="emby-button-foreground">Requests</div></button></div>
<div class="tabContent pageTabContent is-active" data-index="0"></div>
<div class="tabContent pageTabContent" data-index="2"><div class="jellyfinenhanced requests"></div></div>`;

function start(t,{config={},settings,answer={canApprove:true,count:4},url='http://jellyfin.test/web/index.html#/home',html=TAB_HTML}={}){
  const calls=[];const navCbs=[];
  let answers=answer;
  const h=createHarness({html,url,JE:{
    pluginConfig:{DownloadsPageEnabled:true,DownloadsTabBadgeEnabled:true,DownloadsUseNativeTab:true,DownloadsPollIntervalSeconds:30,...config},
    currentSettings:settings,
    t:k=>k==="requests_pending_badge_label"?"{count} pending requests":undefined,
    helpers:{observeTabContainers:()=>{}},
    core:{navigation:{onNavigate:cb=>{navCbs.push(cb);return ()=>{};}},ui:{injectCss:()=>{}},api:{plugin:async (path,options)=>{calls.push((options?.method||'GET')+' '+path);const reply=typeof answers==='function'?answers(path,options):answers;if(reply instanceof Error)throw reply;return reply;}}}
  }});
  t.after(()=>h.close());
  h.load('arr/requests/requests-tab-badge.js');
  const badge=()=>h.window.document.querySelector('.je-requests-tab-badge');
  const settle=()=>new Promise(r=>setTimeout(r,20));
  return {h,calls,badge,settle,navCbs,answer:v=>{answers=v;}};
}

test('an approver sees the number on the Requests tab button and nothing on the others',async t=>{
  const s=start(t);await s.settle();
  assert.equal(s.badge().textContent,'4');
  assert.equal(s.badge().closest('.emby-tab-button').id,'je-native-tab-btn-requests');
  assert.equal(s.h.window.document.querySelectorAll('.je-requests-tab-badge').length,1);
  assert.equal(s.badge().getAttribute('aria-label'),'4 pending requests');
});
test('the number tops out at 99+ and disappears at zero',async t=>{
  const s=start(t,{answer:{canApprove:true,count:150}});await s.settle();
  assert.equal(s.badge().textContent,'99+');
  s.answer({canApprove:true,count:0});s.h.window.document.dispatchEvent(new s.h.window.CustomEvent('je:requests-changed'));await s.settle();
  assert.equal(s.badge(),null);
});
test('someone who cannot approve gets no badge and is not asked again',async t=>{
  const s=start(t,{answer:{canApprove:false,count:0}});await s.settle();
  assert.equal(s.badge(),null);
  s.h.window.document.dispatchEvent(new s.h.window.CustomEvent('je:requests-changed'));await s.settle();
  assert.equal(s.calls.length,1);
});
test('an unknown count or a failed call leaves the badge as it was',async t=>{
  const s=start(t);await s.settle();
  s.answer({canApprove:true,count:null});s.h.window.document.dispatchEvent(new s.h.window.CustomEvent('je:requests-changed'));await s.settle();
  assert.equal(s.badge().textContent,'4');
  s.answer(new Error('down'));s.h.window.document.dispatchEvent(new s.h.window.CustomEvent('je:requests-changed'));await s.settle();
  assert.equal(s.badge().textContent,'4');
});
test('the accent colour class follows its own setting',async t=>{
  const on=start(t,{config:{DownloadsTabBadgeAccent:true}});await on.settle();
  assert.equal(on.h.window.document.getElementById('je-native-tab-btn-requests').classList.contains('je-requests-tab-accent'),true);
  const off=start(t);await off.settle();
  assert.equal(off.h.window.document.getElementById('je-native-tab-btn-requests').classList.contains('je-requests-tab-accent'),false);
});
test('with the setting off, no Requests tab or off Home the module asks for nothing',async t=>{
  for(const config of [{DownloadsTabBadgeEnabled:false},{DownloadsUseNativeTab:false},{DownloadsPageEnabled:false}]){
    const s=start(t,{config});await s.settle();
    assert.equal(s.calls.length,0);assert.equal(s.badge(),null);
  }
});
test('a switch of user starts again from the new user\'s own permission',async t=>{
  const s=start(t,{answer:{canApprove:false,count:0}});await s.settle();
  s.answer({canApprove:true,count:2});
  s.h.window.document.dispatchEvent(new s.h.window.CustomEvent('je:user-data-loaded'));await s.settle();
  assert.equal(s.badge().textContent,'2');
});

test('booting off Home and navigating in with pushState starts the count (no hashchange fires)',async t=>{
  const s=start(t,{url:'http://jellyfin.test/web/index.html#/details?id=1'});await s.settle();
  assert.equal(s.calls.length,0);
  s.h.window.history.pushState({},'','#/home');
  s.navCbs.forEach(cb=>cb());await s.settle();
  assert.equal(s.badge().textContent,'4');
});
test('an answer that does not say whether the user can approve is retried, then given up on',async t=>{
  const s=start(t,{answer:{canApprove:null,count:0}});await s.settle();
  for(let i=0;i<4;i++){s.h.window.document.dispatchEvent(new s.h.window.CustomEvent('je:requests-changed'));await s.settle();}
  assert.equal(s.calls.length,3);
  assert.equal(s.badge(),null);
});
test('a single request reads as singular in the label',async t=>{
  const s=start(t,{answer:{canApprove:true,count:1}});await s.settle();
  assert.equal(s.badge().getAttribute('aria-label'),'1 pending request');
  assert.equal(s.badge().getAttribute('role'),null);
});
test('a request decided on the page counts no more from the press on, and again when that did not happen',async t=>{
  const s=start(t);await s.settle();
  const say=(type,detail)=>s.h.window.document.dispatchEvent(new s.h.window.CustomEvent(type,{detail}));
  say('je:requests-waiting','decided');assert.equal(s.badge().textContent,'3');
  say('je:requests-waiting','undone');assert.equal(s.badge().textContent,'4');
  say('je:requests-waiting','decided');say('je:requests-waiting','decided');assert.equal(s.badge().textContent,'2');
  // One has reached Seerr, which is asked for the number: the old one is not shown in between, and the other is still taken off.
  say('je:requests-waiting','settled');s.answer({canApprove:true,count:3});say('je:requests-changed');
  assert.equal(s.badge().textContent,'2');
  await s.settle();assert.equal(s.badge().textContent,'2');
  say('je:requests-waiting','settled');s.answer({canApprove:true,count:2});say('je:requests-changed');await s.settle();
  assert.equal(s.badge().textContent,'2');
});
test('a page that shows no count is not searched for one at every change, and nothing drawn before stays behind',async t=>{
  const s=start(t);await s.settle();
  const {document,history}=s.h.window,searches=[],search=document.querySelectorAll;
  document.querySelectorAll=selector=>{searches.push(selector);return search.call(document,selector);};
  // Jellyfin takes Home off the page, with the number on its tab.
  const tabs=document.querySelector('.emby-tabs-slider');tabs.remove();
  history.pushState({},'','#/movies');
  for(let i=0;i<5;i++)s.navCbs.forEach(cb=>cb());
  assert.deepEqual(searches,[]);
  assert.equal(tabs.querySelector('.je-requests-tab-badge'),null);
  // Back Home it is there again.
  document.body.prepend(tabs);history.pushState({},'','#/home');
  s.navCbs.forEach(cb=>cb());await s.settle();
  assert.equal(s.badge().textContent,'4');
});

// The requester's half (#1182): their own requests that changed, cleared by opening the Requests page.
const UPDATES={DownloadsTabBadgeEnabled:false,DownloadsStatusBadgeEnabled:true};
const STATUS='/arr/requests/status-changes';
const byPath=(pending,updates)=>path=>path.startsWith(STATUS)?updates:pending;
const fire=(s,name,shown=true)=>{s.h.window.document.dispatchEvent(new s.h.window.CustomEvent(name,{detail:{shown}}));return s.settle();};

test('with both badge switches off nothing is requested and no badge element is added',async t=>{
  const s=start(t,{config:{DownloadsTabBadgeEnabled:false,DownloadsStatusBadgeEnabled:false}});await s.settle();
  assert.deepEqual(s.calls,[]);
  assert.equal(s.badge(),null);
  assert.equal(s.h.window.document.getElementById('je-requests-tab-badge-css'),null);
  assert.equal(s.h.window.JellyfinEnhanced.requestsTabBadge,undefined);
});
test('a requester sees how many of their requests changed, and opening the page clears it',async t=>{
  const s=start(t,{config:UPDATES,answer:{tracked:true,count:2}});await s.settle();
  assert.equal(s.badge().textContent,'2');
  assert.equal(s.badge().getAttribute('aria-label'),'2 request updates');
  assert.deepEqual(s.calls,['GET '+STATUS]);
  s.answer({tracked:true,count:0});await fire(s,'je:requests-changed');
  assert.deepEqual(s.calls,['GET '+STATUS,'POST '+STATUS+'/seen']);
  assert.equal(s.badge(),null);
});
test('a single request update reads as singular in the label',async t=>{
  const s=start(t,{config:UPDATES,answer:{tracked:true,count:1}});await s.settle();
  assert.equal(s.badge().getAttribute('aria-label'),'1 request update');
});
test('opening the page while the count is being asked for still marks it seen',async t=>{
  let release;const held=new Promise(r=>{release=r;});
  const s=start(t,{config:UPDATES,answer:path=>path.endsWith('/seen')?{tracked:true,count:0}:held});
  await fire(s,'je:requests-changed');
  release({tracked:true,count:2});await s.settle();
  assert.deepEqual(s.calls,['GET '+STATUS,'POST '+STATUS+'/seen']);
  assert.equal(s.badge(),null);
});
test('the page being opened away from Home is marked seen too',async t=>{
  const s=start(t,{config:UPDATES,answer:{tracked:true,count:0},url:'http://jellyfin.test/web/index.html#/downloads'});await s.settle();
  assert.equal(s.calls.length,0);
  await fire(s,'je:requests-changed');
  assert.deepEqual(s.calls,['POST '+STATUS+'/seen']);
});
test('with both counts on, approvers keep the pending one, also at zero, and everyone else gets their own',async t=>{
  const both={DownloadsTabBadgeEnabled:true,DownloadsStatusBadgeEnabled:true,DownloadsTabBadgeAccent:false,DownloadsStatusBadgeAccent:true};
  const approver=start(t,{config:both,answer:byPath({canApprove:true,count:0},{tracked:true,count:5})});await approver.settle();
  assert.equal(approver.badge(),null);
  assert.deepEqual(approver.calls,['GET /arr/requests/pending-count']);
  const user=start(t,{config:both,answer:byPath({canApprove:false,count:0},{tracked:true,count:5})});await user.settle();
  assert.equal(user.badge().textContent,'5');
  assert.equal(user.h.window.document.getElementById('je-native-tab-btn-requests').classList.contains('je-requests-tab-accent'),true);
  await fire(user,'je:requests-changed');
  // The approval question is settled: only their own count is asked for from then on.
  assert.deepEqual(user.calls,['GET /arr/requests/pending-count','GET '+STATUS,'POST '+STATUS+'/seen']);
});
test('the user can switch their own count off and on, which does not touch the pending count',async t=>{
  const settings={requestsStatusBadgeEnabled:false};
  const s=start(t,{config:UPDATES,settings,answer:{tracked:true,count:2}});await s.settle();
  assert.equal(s.calls.length,0);assert.equal(s.badge(),null);
  settings.requestsStatusBadgeEnabled=true;s.h.window.JellyfinEnhanced.requestsTabBadge.settingChanged();await s.settle();
  assert.equal(s.badge().textContent,'2');
  settings.requestsStatusBadgeEnabled=false;s.h.window.JellyfinEnhanced.requestsTabBadge.settingChanged();
  assert.equal(s.badge(),null);
  const approver=start(t,{settings:{requestsStatusBadgeEnabled:false}});await approver.settle();
  assert.equal(approver.badge().textContent,'4');
});
test('a failed answer about the user\'s own requests keeps the number',async t=>{
  const s=start(t,{config:UPDATES,answer:{tracked:true,count:2}});await s.settle();
  s.answer({tracked:true,count:null});await fire(s,'je:requests-changed');
  assert.equal(s.badge().textContent,'2');
});
test('a list refetched off screen recounts but is not taken as seen',async t=>{
  const s=start(t,{config:UPDATES,answer:{tracked:true,count:2}});await s.settle();
  await fire(s,'je:requests-changed',false);
  assert.deepEqual(s.calls,['GET '+STATUS,'GET '+STATUS]);
  assert.equal(s.badge().textContent,'2');
});
test('an unconfirmed visit is told again on the next recount, not in a loop',async t=>{
  for(const failure of [new Error('down'),{tracked:true,count:null},{tracked:null,count:0}]){
    const s=start(t,{config:UPDATES,answer:{tracked:true,count:2}});await s.settle();
    s.answer(failure);await fire(s,'je:requests-changed');
    assert.deepEqual(s.calls,['GET '+STATUS,'POST '+STATUS+'/seen']);
    s.answer({tracked:true,count:0});await s.h.window.JellyfinEnhanced.requestsTabBadge.refresh();
    assert.equal(s.calls.at(-1),'POST '+STATUS+'/seen');
    assert.equal(s.badge(),null);
    await s.h.window.JellyfinEnhanced.requestsTabBadge.refresh();
    assert.equal(s.calls.at(-1),'GET '+STATUS);
  }
});
test('a visit is recorded while the user has the count off, for approvers, and when the pending count fails',async t=>{
  const off=start(t,{config:UPDATES,settings:{requestsStatusBadgeEnabled:false},answer:{tracked:true,count:0}});await fire(off,'je:requests-changed');
  assert.deepEqual(off.calls,['POST '+STATUS+'/seen']);
  const both={DownloadsTabBadgeEnabled:true,DownloadsStatusBadgeEnabled:true};
  const approver=start(t,{config:both,answer:byPath({canApprove:true,count:3},{tracked:true,count:0})});await approver.settle();
  await fire(approver,'je:requests-changed');
  assert.equal(approver.calls.at(-1),'POST '+STATUS+'/seen');
  assert.equal(approver.badge().textContent,'3');
  const failing=start(t,{config:both,answer:path=>path.startsWith(STATUS)?{tracked:true,count:0}:Promise.reject(new Error('down'))});await fire(failing,'je:requests-changed');
  assert.ok(failing.calls.includes('POST '+STATUS+'/seen'));
});
test('an outage longer than three answers keeps the number and recovers',async t=>{
  const s=start(t,{config:UPDATES,answer:{tracked:true,count:2}});await s.settle();
  s.answer({tracked:null,count:0});
  for(let i=0;i<5;i++) await s.h.window.JellyfinEnhanced.requestsTabBadge.refresh();
  assert.equal(s.badge().textContent,'2');
  s.answer({tracked:true,count:3});await s.h.window.JellyfinEnhanced.requestsTabBadge.refresh();
  assert.equal(s.badge().textContent,'3');
});
test('a visit that could not be confirmed in time is dropped, as it would clear changes made since',async t=>{
  const s=start(t,{config:UPDATES,answer:{tracked:true,count:2}});await s.settle();
  s.answer(new Error('down'));await fire(s,'je:requests-changed');
  const now=s.h.window.Date.now();s.h.window.Date.now=()=>now+60000;
  s.answer({tracked:true,count:3});await s.h.window.JellyfinEnhanced.requestsTabBadge.refresh();
  assert.equal(s.calls.at(-1),'GET '+STATUS);
  assert.equal(s.badge().textContent,'3');
});
test('the Requests page reports its list as shown only while it is on screen',async t=>{
  const h=createHarness({html:'<div id="je-downloads-container"></div>',url:'http://jellyfin.test/web/index.html#/home',JE:{
    pluginConfig:{},t:()=>undefined,helpers:{},core:{api:{plugin:async()=>({requests:[],totalPages:0})}}}});
  t.after(()=>h.close());
  h.load('arr/requests/requests-page-data.js');
  const {document}=h.window;const P=h.window.JellyfinEnhanced.internals.requestsPage;
  const container=document.getElementById('je-downloads-container');let rects=[{}];let hidden=false;
  container.getClientRects=()=>rects;
  Object.defineProperty(document,'hidden',{get:()=>hidden,configurable:true});
  const seen=[];document.addEventListener('je:requests-changed',e=>seen.push(e.detail?.shown));
  await P.fetchRequests();
  rects=[];await P.fetchRequests(); // behind another Home tab
  rects=[{}];hidden=true;await P.fetchRequests(); // the browser tab is in the background
  assert.deepEqual(seen,[true,false,false]);
  // Coming back loads it again, once, so it counts as seen without auto-refresh.
  const drawn=[];P.renderSection=name=>drawn.push(name);
  const back=async()=>{document.dispatchEvent(new h.window.Event('visibilitychange'));await new Promise(r=>setTimeout(r,20));};
  await back();assert.equal(seen.length,3); // still hidden
  hidden=false;await back();await back();
  assert.deepEqual(seen,[true,false,false,true]);
  assert.deepEqual(drawn,['requests']);
});
