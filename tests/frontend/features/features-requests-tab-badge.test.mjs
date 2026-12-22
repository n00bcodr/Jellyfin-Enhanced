import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness} from '../helpers/harness.mjs';

// The pending-approval count on the Requests tab (#1181): only for approvers, for the native tab and the
// Custom Tabs one alike, hidden at zero, kept as it was when the server cannot say.
const TAB_HTML=`<div class="emby-tabs-slider"><button class="emby-tab-button" data-index="0"><div class="emby-button-foreground">Home</div></button>
<button id="je-native-tab-btn-requests" class="emby-tab-button" data-index="2"><div class="emby-button-foreground">Requests</div></button></div>
<div class="tabContent pageTabContent is-active" data-index="0"></div>
<div class="tabContent pageTabContent" data-index="2"><div class="jellyfinenhanced requests"></div></div>`;

function start(t,{config={},answer={canApprove:true,count:4},url='http://jellyfin.test/web/index.html#/home',html=TAB_HTML}={}){
  const calls=[];const navCbs=[];
  let reply=answer;
  const h=createHarness({html,url,JE:{
    pluginConfig:{DownloadsPageEnabled:true,DownloadsTabBadgeEnabled:true,DownloadsUseNativeTab:true,DownloadsPollIntervalSeconds:30,...config},
    t:k=>k==="requests_pending_badge_label"?"{count} pending requests":undefined,
    helpers:{observeTabContainers:()=>{}},
    core:{navigation:{onNavigate:cb=>{navCbs.push(cb);return ()=>{};}},ui:{injectCss:()=>{}},api:{plugin:async path=>{calls.push(path);if(reply instanceof Error)throw reply;return reply;}}}
  }});
  t.after(()=>h.close());
  h.load('arr/requests/requests-tab-badge.js');
  const badge=()=>h.window.document.querySelector('.je-requests-tab-badge');
  const settle=()=>new Promise(r=>setTimeout(r,20));
  return {h,calls,badge,settle,navCbs,answer:v=>{reply=v;}};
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
