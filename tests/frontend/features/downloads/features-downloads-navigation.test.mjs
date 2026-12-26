import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';
import {createHarness} from '../../helpers/harness.mjs';
import {installJellyfinRouter} from '../../helpers/jellyfin-router.mjs';
const files=['styles','data','render-helpers','render-cards','render','actions','init'];
function setup(t){
 const h=createHarness({url:'http://jellyfin.test/web/index.html#/home',JE:{internals:{},pluginConfig:{DownloadsPageEnabled:true},t:()=>'',escapeHtml:s=>String(s??''),cdn:{selfhst:()=>''},toast:()=>{},
  session:{getEpoch:()=>0,isCurrent:e=>e===0,onUserChange:()=>()=>{}},
  helpers:{clearAvatarObjectUrlCache(){},hydrateAvatarImages(){},isAdmin:()=>false,onSidebarRebuilt(){},onNavigate:()=>()=>{}},
  core:{api:{plugin:async p=>p.startsWith('/arr/queue')?{items:[]}:{requests:[],items:[]}},ui:{injectCss(){},skeletonGridHtml:()=>'',isTvLayout:()=>false},lifecycle:{register:()=>({track:r=>r,untrack(){}})}}},
  apiClient:{ajax:async()=>({results:[]}),getUrl:p=>p,serverAddress:()=>'http://server'}});
 t.after(()=>h.close());
 for(const f of files)h.load('arr/requests/requests-page-'+f+'.js');
 return h;
}
test('in-app navigation to Downloads keeps it over the router\'s Page not found page by hash or router, and leaving still hides it',async t=>{
 const h=setup(t);const router=installJellyfinRouter(h);h.JE.downloadsPage.initialize();
 await router.go('#/downloads');assert.deepEqual(router.seen(),{visible:['je-downloads-page'],title:'Requests'});
 await router.go('#/home');assert.deepEqual(router.seen(),{visible:['indexPage'],title:'Home'});
 await router.push('#/downloads');assert.deepEqual(router.seen(),{visible:['je-downloads-page'],title:'Requests'});
 await router.push('#/home');assert.deepEqual(router.seen(),{visible:['indexPage'],title:'Home'});
});
test('what a visit more than half an hour ago showed is not there as the page opens again, before it is read anew',async t=>{
 const h=setup(t);const router=installJellyfinRouter(h);let now=Date.now(),later;h.window.Date.now=()=>now;
 const films={requests:[{id:1,title:'Film 1',type:'movie',requestStatus:2,mediaStatus:'Approved'}],totalPages:1};
 h.JE.pluginConfig.JellyseerrEnabled=true;h.JE.core.api.plugin=async p=>p.startsWith('/arr/requests')?later??films:{items:[]};
 h.JE.downloadsPage.initialize();const shown=()=>h.document.getElementById('je-downloads-page').textContent;
 await router.go('#/downloads');await tick();assert.match(shown(),/Film 1/);
 await router.go('#/home');now+=29*60_000;later=new Promise(()=>{});
 await router.go('#/downloads');await tick();assert.match(shown(),/Film 1/);
 await router.go('#/home');now+=31*60_000;
 await router.go('#/downloads');await tick();assert.doesNotMatch(shown(),/Film 1/);
});
test('standalone Requests title link navigates on plain click and lets modified clicks open a new tab',async t=>{
 const h=setup(t);const router=installJellyfinRouter(h);const opened=[];
 h.window.Emby={Page:{showItem:id=>opened.push(id)}};
 h.JE.pluginConfig.JellyseerrEnabled=true;
 h.JE.core.api.plugin=async p=>p.startsWith('/arr/requests')?{requests:[{id:1,title:'Film 1',type:'movie',requestStatus:2,mediaStatus:'Available',jellyfinMediaId:'item-1'}],totalPages:1}:{items:[]};
 h.JE.downloadsPage.initialize();
 await router.go('#/downloads');await tick();
 const link=h.document.querySelector('#je-downloads-page .je-request-title-link');
 assert.equal(link.tagName,'A');assert.equal(link.getAttribute('href'),'#/details?id=item-1');
 assert.equal(link.dispatchEvent(new h.window.MouseEvent('click',{bubbles:true,cancelable:true,ctrlKey:true})),true);
 assert.deepEqual(opened,[]);
 assert.equal(link.dispatchEvent(new h.window.MouseEvent('click',{bubbles:true,cancelable:true,button:0})),false);
 assert.deepEqual(opened,['item-1']);
});
