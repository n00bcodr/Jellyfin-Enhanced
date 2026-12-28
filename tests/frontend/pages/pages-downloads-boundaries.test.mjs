import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,deferred} from '../helpers/harness.mjs';
import {settle,until} from '../helpers/runtime/clock.mjs';
import { withoutIs } from '../helpers/old-selectors.mjs';
const files=['styles','data','render-helpers','render-cards','render','actions','init'];
function setup(t,{api=async p=>p.startsWith('/arr/queue')?{items:[]}:{requests:[],items:[]},ajax=async()=>({results:[]}),render=true}={}){
 let epoch=0;const resets=new Map(),calls=[],resources=[];
 const h=createHarness({html:'<div id="je-downloads-container"></div>',JE:{internals:{},pluginConfig:{JellyseerrEnabled:true,DownloadsShowHistory:true,DownloadsPageShowIssues:true,DownloadsPageEnabled:true},t:()=>'',escapeHtml:s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),cdn:{selfhst:()=>''},toast:()=>{},session:{getEpoch:()=>epoch,isCurrent:e=>e===epoch,onUserChange:(k,f)=>{resets.set(k,f);return ()=>resets.delete(k);}},helpers:{clearAvatarObjectUrlCache(){},hydrateAvatarImages(){},isAdmin:()=>false,onSidebarRebuilt(){},onNavigate:()=>()=>{}},core:{api:{plugin:async(...args)=>{calls.push(args);return api(...args);}},ui:{injectCss(){},skeletonGridHtml:()=>'',isTvLayout:()=>false},lifecycle:{register:()=>({track:r=>{resources.push(r);return r;},untrack(){}})}}},apiClient:{ajax,getUrl:p=>p,serverAddress:()=> 'http://server'}});
 t.after(()=>h.close());for(const f of render?files:['data'])h.load('arr/requests/requests-page-'+f+'.js');
 const P=h.JE.internals.requestsPage;if(!render)P.renderPage=P.renderSection=()=>{};
 return {...h,P,calls,resources,change(){epoch++;resets.forEach(fn=>fn());}};
}
test('last requests selection owns response even when the previous request finishes later',async t=>{
 const old=deferred(),next=deferred();let n=0;const h=setup(t,{render:false,api:()=>++n===1?old.promise:next.promise});
 const a=h.P.fetchRequests();h.P.state.requestsFilter='pending';const b=h.P.fetchRequests();next.resolve({requests:[{id:2}],canApproveRequests:false});await b;
 old.resolve({requests:[{id:1}],canApproveRequests:true});await a;assert.equal(h.P.state.requests[0].id,2);assert.equal(h.P.state.canApproveRequests,false);
});
test('a queue that no instance could give is a failure with a way to try again, not "no active downloads"',async t=>{
 const down={source:'Sonarr',instanceName:'HD',reason:'HTTP 502'},item={id:'1',title:'Film',status:'downloading',source:'Radarr',progress:5};
 let answer={items:[],errors:[down]};const h=setup(t,{api:async p=>p.startsWith('/arr/queue')?answer:{requests:[],items:[]}});
 const shown=async()=>{await h.P.loadAllData();h.P.renderPage();return h.document.querySelector('.je-active-downloads-section');};
 let section=await shown();
 assert.match(section.textContent,/requests_downloads_load_failed|Unable to load downloads/);assert.doesNotMatch(section.textContent,/no_active_downloads|No active downloads/);
 assert.ok(section.querySelector('button[data-action]'),'try again');
 // The other instances' downloads are shown, and an empty queue of instances that all answered is one.
 answer={items:[item],errors:[down]};section=await shown();assert.ok(section.querySelector('.je-downloads-grid'));assert.doesNotMatch(section.textContent,/load_failed|Unable to load/);
 answer={items:[],errors:[]};section=await shown();assert.match(section.textContent,/no_active_downloads|No active downloads/);
});
test('issue enrichment does not cancel the independent requests lane',async t=>{
 const requests=deferred();const h=setup(t,{render:false,api:()=>requests.promise,ajax:async o=>o.url.includes('/issue')?{results:[{media:{mediaType:'tv',tmdbId:42}},{media:{mediaType:'tv',tmdbId:43}}]}:{title:'Series'}});
 const a=h.P.fetchRequests();await h.P.fetchIssues();requests.resolve({requests:[{id:9}]});await a;assert.equal(h.P.state.requests[0].id,9);assert.equal(h.P.state.issues.length,2);
});
test('navigation invalidates in-flight loads and loading completion render',async t=>{
 const pending=deferred();const h=setup(t,{render:false,api:()=>pending.promise});let renders=0;h.P.renderPage=h.P.renderSection=()=>renders++;
 const run=h.P.loadAllData();h.window.history.replaceState({},'','#/other');h.window.dispatchEvent(new h.window.Event('popstate'));
 pending.resolve({items:[{id:'old'}],requests:[{id:'old'}]});await run;assert.equal(renders,1);assert.equal(h.P.state.downloads.length,0);assert.equal(h.P.state.isLoading,false);
});
test('already-sent approval reconciles success after switch without new-account requests or rendering',async t=>{
 const pending=deferred();const h=setup(t,{api:(_p,o)=>o?.method==='POST'?pending.promise:Promise.resolve({requests:[{id:5,requestStatus:1}],canApproveRequests:true})});await h.P.fetchRequests();h.P.renderPage();h.calls.length=0;const button=h.document.querySelector('.je-request-card .je-request-approve-btn');
 h.P.handleRequestAction(button,'approve');h.change();assert.equal(h.document.querySelector('.je-request-card'),null,'the previous account\'s cards go at once');pending.resolve({});await new Promise(resolve=>setImmediate(resolve));h.P.renderPage();assert.equal(h.document.querySelector('.je-request-card'),null,'nor does a later draw bring them back');assert.equal(h.calls.length,1);assert.equal(h.P.state.decisions.size,0);
});
for(const [failure,outcome] of [[{status:403},'failed'],[new Error('network interrupted'),'uncertain']])test('approval failure preserves '+outcome+' outcome without automatic retry',async t=>{
 const h=setup(t,{render:false,api:async(_p,o)=>{if(o?.method==='POST')throw failure;return {requests:[{id:5,requestStatus:1}],canApproveRequests:true};}});await h.P.fetchRequests();h.calls.length=0;h.expectConsoleError('Failed to approve');h.document.body.innerHTML='<button data-request-id="5"><span class="material-icons">check</span></button>';const btn=h.document.querySelector('button');
 h.P.handleRequestAction(btn,'approve');await new Promise(resolve=>setImmediate(resolve));assert.equal(h.calls.filter(([,o])=>o?.method==='POST').length,1);assert.equal(h.calls[0][1].skipRetry,true);assert.equal(btn.disabled,false);assert.equal(h.P.state.decisions.size,0,'the request is as it was');
 // Only an unknown outcome is looked up in the list.
 assert.equal(h.calls.length,outcome==='uncertain'?2:1);
});
test('detached and hidden buttons and stale selection never send a write',async t=>{
 const h=setup(t,{render:false});const button=h.document.createElement('button');button.dataset.requestId='5';await h.P.handleRequestAction(button,'approve');
 const container=h.document.querySelector('#je-downloads-container');container.append(button);container.className='hide';await h.P.handleRequestAction(button,'approve');container.className='';h.P.state.requests=[{id:6,requestStatus:1}];h.P.state.canApproveRequests=true;await h.P.handleRequestAction(button,'approve');assert.equal(h.calls.length,0);
});
test('malformed queue response surfaces failure, not a successful empty state',async t=>{
 const h=setup(t,{api:async p=>p.startsWith('/arr/queue')?{items:[{progress:'bad'}]}:{requests:[],items:[]}});h.expectConsoleError('Failed to fetch downloads');await h.P.loadAllData();assert.equal(h.P.state.downloadsError,true);assert.match(h.document.body.textContent,/Unable to load downloads/);
});
test('an answer without its list is a failure, not an empty section, and tells the tab count of no requests seen',async t=>{
 const h=setup(t,{api:async()=>({})});let announced=0;h.document.addEventListener('je:requests-changed',()=>announced++);
 for(const what of ['downloads','requests','history'])h.expectConsoleError(`Failed to fetch ${what}`);
 await h.P.loadAllData();
 const {downloadsError,requestsError,historyError}=h.P.state;
 assert.deepEqual({downloadsError,requestsError,historyError,announced},{downloadsError:true,requestsError:true,historyError:true,announced:0});
});
test('history that failed on every instance shows the failure, not "no history"',async t=>{
 const h=setup(t,{api:async p=>p.startsWith('/arr/history')?{items:[],totalPages:0,visible:true,errors:[{instanceName:'Sonarr',source:'Sonarr',reason:'HTTP 500'}]}:p.startsWith('/arr/queue')?{items:[]}:{requests:[]}});
 await h.P.loadAllData();assert.equal(h.P.state.historyError,true);assert.match(h.document.querySelector('.je-history-section').textContent,/Unable to load history/);
});
test('queue titles, ETA and search markup cannot create elements; progress remains bounded',t=>{
 const h=setup(t);h.P.state.downloads=[{title:'<img id="attack">',subtitle:'<svg onload="x">',timeRemaining:'<img id="eta">',progress:900,status:'Downloading'}];h.P.state.downloadsSearchVisible=true;h.P.state.downloadsSearchQuery='" autofocus onfocus="x';h.P.renderPage();
 assert.equal(h.document.querySelector('#attack,#eta,[onfocus]'),null);assert.equal(h.document.querySelector('.je-downloads-search-input').value,'" autofocus onfocus="x');
 h.P.state.downloadsSearchQuery='';h.P.renderPage();assert.equal(h.document.querySelector('.je-download-progress-bar').style.width,'100%');
});
test('each generated entry shares one owner and repeated evaluation does not replace state',t=>{
 const h=setup(t);const state=h.P.state,owner=h.P.runtime;state.requests=[{id:5}];for(const file of files)h.load('arr/requests/requests-page-'+file+'.js');assert.equal(h.P.state,state);assert.equal(h.P.runtime,owner);assert.equal(owner.installed.size,7);
});
test('colliding titles with delimiters and different instances do not form a pack',t=>{
 const h=setup(t);const entries=[1,2,3].map(n=>({source:'Sonarr',title:'Series',seasonNumber:1,episodeNumber:n,progress:0,instanceId:n,instanceName:'same name'}));assert.equal(h.P.groupDownloads(entries).every(g=>g.type==='single'),true);
});
// With several services of a kind the server leaves the name out for somebody with a limit; their icon reads "Sonarr" then.
test('a download is found by the name of its service, or by its kind where that is not told, and equal rows of two services stay two',t=>{
 const h=setup(t);const row={id:'1',status:'downloading',progress:5};
 h.P.state.downloads=[{...row,title:'Film',source:'Radarr',instanceId:0,instanceName:'Our films'},...[0,1].map(instanceId=>({...row,title:'Series',source:'Sonarr',instanceId}))];
 h.P.state.downloadsSearchVisible=true;
 const found=query=>{h.P.state.downloadsSearchQuery=query;h.P.renderPage();return new Set([...h.document.querySelectorAll('.je-download-card')].map(card=>card.dataset.row)).size;};
 assert.deepEqual(['','sonarr','our films','radarr'].map(found),[3,2,1,0]);
});
test('hiding custom tab prevents pending data and external links from updating the DOM',async t=>{
 const pending=deferred();const h=setup(t,{api:()=>pending.promise});const container=h.document.querySelector('#je-downloads-container');const panel=h.document.createElement('section');panel.className='tabContent is-active';container.replaceWith(panel);panel.append(container);h.P.state._customTabContainer=container;
 const run=h.P.loadAllData();panel.classList.remove('is-active');pending.resolve({items:[{id:9}],requests:[{id:9}]});await run;assert.equal(h.P.state.downloads.length,0);
});

test('disposed feature rejects new refresh and request reads before sending network work',async t=>{
 const h=setup(t,{render:false});h.P.runtime.dispose();await h.P.loadAllData();await h.P.fetchRequests();assert.equal(h.calls.length,0);
});
test('server identity change rejects an in-flight response even before session notification',async t=>{
 const pending=deferred();const h=setup(t,{render:false,api:()=>pending.promise});const run=h.P.fetchRequests();h.window.ApiClient.serverAddress=()=> 'http://other-server';pending.resolve({requests:[{id:'old-server'}],canApproveRequests:true});await run;assert.equal(h.P.state.requests.length,0);assert.equal(h.P.state.canApproveRequests,false);
});
test('each section that failed to load says so from the translations',async t=>{
 const h=setup(t,{api:async p=>{throw new Error('offline '+p);}});h.JE.t=key=>key;
 h.expectConsoleError('Failed to fetch downloads');h.expectConsoleError('Failed to fetch requests');h.expectConsoleError('Failed to fetch history');
 await h.P.loadAllData();
 assert.match(h.document.querySelector('.je-active-downloads-section').textContent,/requests_downloads_load_failed/);
 assert.match(h.document.querySelector('.je-requests-section').textContent,/requests_requests_load_failed/);
 assert.match(h.document.querySelector('.je-history-section').textContent,/requests_history_load_failed/);
 // Upstream 8859de47 gave each Try again the tab buttons' look; upstream c930a60b moved it into the shared error state
 // (its button follows the text colour, so it reads on any theme) and runs it from a delegated data-action.
 for(const section of ['.je-active-downloads-section','.je-requests-section','.je-history-section']){
  const button=h.document.querySelector(`${section} .je-page-state[role="alert"] button[data-action="retry"]`);
  assert.ok(button,`${section} offers Try again`);
 }
 assert.equal(h.document.querySelector('#je-downloads-container [onclick]'),null);
 const before=h.calls.length;
 h.document.querySelector('.je-requests-section button[data-action="retry"]').click();
 await new Promise(r=>setTimeout(r,0));
 assert.ok(h.calls.length>before,'Try again loads the page again');
});

// Upstream c930a60b: a poll that builds the same markup leaves the page alone, a real change puts focus back on the
// same control (found by what it is, not where it was), and filter tabs and pagination run from data-action.
const request=(id,title)=>({id,title,type:'movie',requestStatus:2,mediaStatus:'Approved'});
test('a poll that builds the same markup keeps the DOM, its focus and hydrated state',async t=>{
 const h=setup(t);const box=h.document.getElementById('je-downloads-container');
 Object.assign(h.P.state,{isLoading:false,requests:[request(1,'One')]});
 h.P.renderPage(box);
 const tabButton=box.querySelectorAll('.je-requests-tab')[2];tabButton.focus();
 const grid=box.querySelector('.je-requests-grid'),card=box.querySelector('.je-request-card');
 h.P.renderPage(box);
 assert.equal(box.querySelector('.je-requests-grid'),grid,'unchanged markup is not rebuilt');
 h.P.state.requests=[request(1,'One'),request(2,'Two')];
 h.P.renderPage(box);
 assert.equal(box.querySelectorAll('.je-request-card').length,2);
 assert.equal(box.querySelector('.je-request-card'),card,'a new request leaves the card of another as it is');
 assert.equal(h.document.activeElement,tabButton,'focus stays on the (third) filter tab after a real change');
});
test('filter tabs and pagination run from data-action, not inline handlers',async t=>{
 const h=setup(t);const box=h.document.getElementById('je-downloads-container');const calls=[];
 h.P.filterRequests=f=>calls.push(['filter',f]);h.P.nextPage=()=>calls.push(['next']);
 Object.assign(h.P.state,{isLoading:false,requests:[request(1,'One')],requestsTotalPages:3});
 h.P.renderPage(box);
 assert.equal(box.querySelector('[onclick]'),null);
 box.querySelector('[data-action="requests-filter"][data-value="pending"]').click();
 box.querySelector('[data-action="requests-next"]').click();
 assert.deepEqual(calls,[['filter','pending'],['next']]);
});
test('a full render after a re-rendered section shows the lists as they are now',async t=>{
 const h=setup(t);const box=h.document.getElementById('je-downloads-container');
 Object.assign(h.P.state,{isLoading:false,requests:[request(1,'One')]});
 h.P.renderPage(box);
 h.P.state.requests=[request(2,'Two')];h.P.renderSection('requests');
 h.P.state.requests=[request(1,'One')];h.P.renderPage(box);
 assert.match(box.querySelector('.je-requests-section').textContent,/One/);
});
test('the Requests and Issues filters are remembered per user, restored once, and reset for another user',async t=>{
 const h=setup(t);let user='alice';h.window.ApiClient.getCurrentUserId=()=>user;h.P.renderSection=()=>{};
 h.P.filterRequests('pending');h.P.filterIssues('resolved');
 assert.deepEqual(JSON.parse(h.window.localStorage.getItem('je-requests-view:alice')),{requestsFilter:'pending',issuesFilter:'resolved'});
 h.change();user='bob';
 assert.equal(h.P.state.requestsFilter,'all');assert.equal(h.P.state.issuesFilter,'open');
 h.window.localStorage.setItem('je-requests-view:bob',JSON.stringify({requestsFilter:'bogus',issuesFilter:'resolved'}));
 await h.P.loadAllData();
 assert.equal(h.P.state.requestsFilter,'all','an unknown saved filter is ignored');assert.equal(h.P.state.issuesFilter,'resolved');
 h.change();user='alice';await h.P.loadAllData();
 assert.equal(h.P.state.requestsFilter,'pending');assert.equal(h.P.state.issuesFilter,'resolved');
 assert.ok(h.calls.some(([path])=>String(path).includes('filter=pending')),'the restored filter is the one fetched');
});
/** The page in its host, with the real tab script, over a server with two downloads; its clock runs only in `poll`. */
async function hosted(t,mode){
 const api=async p=>p.startsWith('/arr/queue')?{items:[{id:'1',title:'Alpha',source:'Sonarr',status:'Downloading',progress:30},{id:'2',title:'Beta',source:'Radarr',status:'Paused',progress:50}]}:{requests:[],items:[]};
 const h=setup(t,{api,render:false}),{document,window}=h,registered=[];
 window.history.replaceState({},'','#/home');
 document.body.innerHTML='<div class="mainAnimatedPages"><div class="page" id="indexPage"><div class="tabContent is-active"><div class="jellyfinenhanced requests"></div></div></div></div>';
 Object.assign(h.JE.pluginConfig,{DownloadsPagePollingEnabled:true,DownloadsPollIntervalSeconds:5,DownloadsUseCustomTabs:mode==='custom',DownloadsUseNativeTab:mode==='native'});
 const tab=document.querySelector('.tabContent'),timers=new Map();let id=0;
 window.setInterval=fn=>{timers.set(++id,fn);return id;};window.clearInterval=key=>timers.delete(key);
 h.JE.nativeTabs={register:(name,_title,mount)=>{registered.push(name);tab.replaceChildren();mount(tab);}};
 Object.assign(h.JE.helpers,{isActiveTabContainer:el=>el.isConnected&&!!el.closest('.tabContent.is-active'),observeTabContainers:(_name,selector,changed,{passMatches=false}={})=>{const o=new window.MutationObserver(()=>passMatches?changed(document.querySelectorAll(selector)):changed());o.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class']});t.after(()=>o.disconnect());return()=>o.disconnect();}});
 for(const f of files)h.load('arr/requests/requests-page-'+f+'.js');
 const settled=async()=>{for(let i=0;i<10;i++)await new Promise(resolve=>setImmediate(resolve));};
 const poll=async()=>{for(const fn of [...timers.values()])fn();await settled();};
 h.JE.downloadsPage.initialize();
 if(mode==='standalone')h.JE.downloadsPage.showPage();else h.load('arr/requests/requests-custom-tab.js');
 // The tab script looks for the page's own at intervals.
 await (mode==='standalone'?settled():poll());
 return {...h,tab,registered,settled,page:h.JE.downloadsPage,cards:()=>document.querySelectorAll('.je-download-card').length,polling:()=>h.JE.downloadsPage._state.pollTimer!==null,poll};
}
for(const mode of ['custom','native'])test(mode+' tab stops polling when it is left and draws and polls again on return',async t=>{
 const h=await hosted(t,mode);assert.deepEqual(h.registered,mode==='native'?['requests']:[]);assert.equal(h.cards(),2);assert.equal(h.polling(),true);
 h.tab.classList.remove('is-active');await h.settled();assert.equal(h.polling(),false);
 h.calls.length=0;await h.poll();assert.equal(h.calls.length,0,'nothing is asked for a tab nobody sees');
 h.tab.classList.add('is-active');await h.settled();assert.equal(h.cards(),2);assert.equal(h.polling(),true);
});
test('removing a plugin page\'s container ends its polling at the next tick',async t=>{
 const h=await hosted(t,'standalone'),{document,page}=h;page.hidePage();document.querySelector('#je-downloads-page').remove();
 const container=document.createElement('div');container.id='je-downloads-container';document.body.append(container);
 page._state._pluginPageVisible=true;page.renderPage();page.startPolling();assert.equal(h.polling(),true);
 container.remove();h.calls.length=0;await h.poll();assert.equal(h.polling(),false);assert.equal(h.calls.length,0);
});
test('hiding the standalone page stops its polling, and an answer still on its way is not drawn',async t=>{
 const h=await hosted(t,'standalone'),late=deferred();assert.equal(h.cards(),2);assert.equal(h.polling(),true);
 h.JE.core.api.plugin=()=>late.promise;h.page.refresh();
 h.page.hidePage();h.window.history.replaceState({},'','#/other');late.resolve({items:[{id:999,title:'Stale secret'}]});await h.settled();
 assert.doesNotMatch(h.document.body.textContent,/Stale secret/);assert.equal(h.polling(),false);
});
for(const kind of ['lists','links'])test(`Downloads answers that come when the window is closed already are let go without an error (${kind})`,async t=>{
 const late=[],pending=deferred();let asked=false;
 const hear=e=>late.push(String(e));process.on('unhandledRejection',hear);t.after(()=>process.off('unhandledRejection',hear));
 const h=setup(t,{api:async path=>{
  if(kind==='links'){
   if(path.startsWith('/arr/links')){asked=true;return pending.promise;}
   return path.startsWith('/arr/requests')?{requests:[{id:1,tmdbId:42,type:'movie',title:'Film'}],totalPages:1}:{items:[]};
  }
  asked=true;return pending.promise;
 }});
 if(kind==='links'){h.JE.pluginConfig.ArrLinksEnabled=true;h.JE.helpers.isAdmin=()=>true;}
 h.JE.downloadsPage.renderForCustomTab(h.document.getElementById('je-downloads-container'));
 await until(()=>asked,'answer is on its way');
 h.close();
 pending.resolve(kind==='links'
  ?{movies:{42:{matches:[{instanceUrl:'https://radarr.example',urlMappings:'',titleSlug:''}]}}}
  :{items:[{id:'1',title:'Late'}],requests:[{id:1,title:'Late'}],totalPages:1,visible:true});
 await settle();
 assert.deepEqual(late,[]);
 assert.deepEqual(h.errors,[]);
});

// Engines before Chrome 88 (older Tizen and webOS TVs) throw a SyntaxError for :is() in querySelector.
test('the page draws what it loaded where the browser has no :is(), and still waits for a focused Approve',async t=>{
 const answer=id=>({requests:[{id,title:'A',type:'movie',requestStatus:1,mediaStatus:'Pending'}],canApproveRequests:true});let id=1;
 const h=setup(t,{api:async p=>p.startsWith('/arr/queue')?{items:[]}:p.startsWith('/arr/history')?{items:[],totalPages:0}:answer(id)});withoutIs(t,h);
 await h.P.loadAllData();
 const button=h.document.querySelector('.je-request-card .je-request-approve-btn');assert.ok(button,'the requests are drawn');
 button.focus();id=2;await h.P.loadAllData();
 assert.equal(h.document.querySelector('.je-request-approve-btn'),button,'nothing moves under a focused Approve');
 button.blur();await h.P.loadAllData();
 assert.equal(h.document.querySelector('.je-request-approve-btn').getAttribute('data-request-id'),'2');
});
