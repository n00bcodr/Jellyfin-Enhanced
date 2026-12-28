import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,deferred,plain} from '../helpers/harness.mjs';
function setup(t,{api=async()=>({items:[],requests:[]}),ajax=async()=>({results:[]}),config={},html='',globals={}}={}){
  let epoch=0,changed;const notices=[],calls=[];
  const h=createHarness({html,globals,JE:{pluginConfig:{JellyseerrEnabled:true,DownloadsPageShowIssues:true,DownloadsShowHistory:true,...config},helpers:{},t:key=>key,toast:message=>notices.push(message),session:{getEpoch:()=>epoch,isCurrent:value=>value===epoch,onUserChange:(_key,fn)=>{changed=fn;}},core:{api:{plugin:async(...args)=>{calls.push(args);return api(...args);}}}},apiClient:{ajax,getUrl:(path,params)=>'http://jellyfin.test'+path+(params?'?'+new URLSearchParams(params):'')}});
  t.after(()=>h.close());h.load('arr/requests/requests-page-data.js');const P=h.JE.internals.requestsPage;const rendered=[];P.renderPage=P.renderSection=()=>rendered.push(P.state.isLoading);
  return {...h,P,notices,calls,rendered,switchUser:()=>{epoch++;changed();}};
}
// Pages hold whole grid rows: with three live columns that is four rows of 12 cards.
const grids='<div class="je-requests-grid"></div><div class="je-issues-grid"></div><div class="je-history-grid"></div>';
test('downloads page loads queue, whole-row requests/issues/history pages while exposing loading lifecycle',async t=>{
  let columns='1fr 1fr 1fr';const ajaxUrls=[];
  const h=setup(t,{html:grids,globals:{getComputedStyle:()=>({gridTemplateColumns:columns})},ajax:async options=>{ajaxUrls.push(new URL(options.url));return {results:[],pageInfo:{pages:3}};},
    api:async path=>path.startsWith('/arr/queue')?{items:[{id:'download'}]}:path.startsWith('/arr/requests')?{requests:[{id:'request'}],totalPages:4,canApproveRequests:true}:{items:[{id:'history'}],visible:true,totalPages:3}});
  const page=(prefix,from=0)=>new URL(h.calls.slice(from).find(([p])=>p.startsWith(prefix))[0],'http://test').searchParams;
  Object.assign(h.P.state,{requestsPageSize:12,issuesPageSize:12,historyPageSize:12,requestsPage:2,requestsFilter:'pending',issuesPage:3,historyPage:3});
  await h.P.loadAllData();assert.deepEqual(h.rendered,[true,true,true,true,true],'placeholders, then each of the four answers as it arrives');assert.equal(h.P.state.isLoading,false);assert.equal(h.P.state.downloads[0].id,'download');assert.equal(h.P.state.requests[0].id,'request');assert.equal(h.P.state.history[0].id,'history');assert.equal(h.P.state.canApproveRequests,true);
  assert.deepEqual([page('/arr/requests').get('skip'),page('/arr/requests').get('take'),page('/arr/requests').get('filter')],['12','12','pending']);
  assert.deepEqual([ajaxUrls[0].searchParams.get('skip'),ajaxUrls[0].searchParams.get('take')],['24','12']);
  assert.deepEqual([page('/arr/history').get('skip'),page('/arr/history').get('take')],['24','12']);
  // A column-count change re-sizes the page and returns to page 1; at 13 columns History drops to three rows under its 48-card cap.
  columns=Array(13).fill('1fr').join(' ');const before=h.calls.length;await h.P.loadAllData();
  assert.deepEqual([page('/arr/requests',before).get('skip'),page('/arr/requests',before).get('take'),h.P.state.requestsPage],['0','52',1]);
  assert.deepEqual([ajaxUrls[1].searchParams.get('skip'),ajaxUrls[1].searchParams.get('take'),h.P.state.issuesPage],['0','52',1]);
  assert.deepEqual([page('/arr/history',before).get('skip'),page('/arr/history',before).get('take'),h.P.state.historyPage],['0','39',1]);
});
test('downloads pending queue, request, issue and history responses cannot restore previous account data or permissions',async t=>{
  const pending=deferred(),issues=deferred();const h=setup(t,{api:()=>pending.promise,ajax:()=>issues.promise});
  // The previous account could approve: the switch itself must revoke that.
  h.P.state.canApproveRequests=true;
  const run=h.P.loadAllData();h.switchUser();assert.equal(h.P.state.canApproveRequests,false);
  // The new account's history is hidden; the previous account's late response says visible.
  h.P.state.historyVisible=false;
  pending.resolve({items:[{id:'old'}],requests:[{id:'old'}],canApproveRequests:true,visible:true});issues.resolve({results:[{id:'old'}],pageInfo:{pages:9}});await run;
  assert.equal(h.P.state.downloads.length,0);assert.equal(h.P.state.requests.length,0);assert.equal(h.P.state.history.length,0);assert.equal(h.P.state.canApproveRequests,false);
  assert.equal(h.P.state.historyVisible,false);
  assert.equal(h.P.state.issues.length,0);assert.equal(h.P.state.issuesTotalPages,1);
});
test('downloads queue, request, issue and history failures from before an account switch keep the new account lists',async t=>{
  const pending=deferred(),issues=deferred();const h=setup(t,{api:()=>pending.promise,ajax:()=>issues.promise});
  for(const source of ['downloads','requests','issues','history'])h.expectConsoleError(`Requests Page: Failed to fetch ${source}:`);
  const run=h.P.loadAllData();h.switchUser();
  Object.assign(h.P.state,{downloads:[{id:'new'}],requests:[{id:'new'}],issues:[{id:'new'}],history:[{id:'new'}]});
  pending.reject(new Error('offline'));issues.reject(new Error('offline'));await run;
  for(const list of ['downloads','requests','issues','history'])assert.deepEqual(plain(h.P.state[list]),[{id:'new'}],list);
  assert.equal(h.P.state.issuesError,false);
});
test('downloads issue media details resolving after an account switch do not fill the new account cache',async t=>{
  const late={42:deferred(),43:deferred()};let lateLookups=0;const lookups=[];
  const h=setup(t,{ajax:options=>{
    if(options.url.includes('/issue'))return Promise.resolve({results:[{id:1,media:{mediaType:'tv',tmdbId:42}},{id:2,media:{mediaType:'movie',tmdbId:43}}]});
    const id=options.url.match(/(\d+)$/)[1];lookups.push(id);
    return lateLookups++<2?late[id].promise:Promise.resolve({id:Number(id),name:`New ${id}`,title:`New ${id}`});
  }});
  const run=h.P.fetchIssues();for(let i=0;i<5&&lateLookups<2;i++)await new Promise(resolve=>setImmediate(resolve));
  h.switchUser();late[42].resolve({id:42,name:'Previous account view'});late[43].reject(new Error('offline'));await run;
  // Neither the late success nor the late failure is cached for the new account: both are looked up again.
  await h.P.fetchIssues();assert.deepEqual(lookups.sort(),['42','42','43','43']);
  assert.deepEqual(plain(h.P.state.issues).map(issue=>issue.media.title),['New 42','New 43']);
});
test('downloads issue permission denial is sticky for current user and resets on account switch',async t=>{
  let count=0;const h=setup(t,{ajax:async()=>{count++;throw {status:403};}});
  await h.P.fetchIssues();await h.P.fetchIssues();assert.equal(count,1);assert.equal(h.notices.length,0);assert.equal(h.P.state.issuesPermissionDenied,true);
  h.switchUser();await h.P.fetchIssues();assert.equal(count,2);assert.equal(h.notices.length,0);
});
test('downloads stale issue denial does not deny the new account',async t=>{
  const pending=deferred();const h=setup(t,{ajax:()=>pending.promise});
  const run=h.P.fetchIssues();h.switchUser();pending.reject({status:403});await run;assert.equal(h.P.state.issuesPermissionDenied,false);assert.equal(h.notices.length,0);
});
test('downloads issues hydrate alternate metadata shapes and reuse cache only within account',async t=>{
  const calls=[];const h=setup(t,{ajax:async options=>{calls.push(options);return options.url.includes('/issue')?{results:[{id:1,media:{mediaType:'tv',tmdbId:42}}],pageInfo:{pages:2}}:{id:42,name:'Series',poster_path:'/poster.jpg',first_air_date:'2020-01-01'};}});
  await h.P.fetchIssues();await h.P.fetchIssues();assert.equal(calls.length,3);
  assert.equal(h.P.state.issues[0].media.title,'Series');assert.equal(h.P.state.issues[0].media.posterPath,'/poster.jpg');assert.equal(h.P.state.issuesTotalPages,2);
  assert.equal(calls[0].headers['X-Jellyfin-User-Id'],'user-a');
  h.switchUser();await h.P.fetchIssues();assert.equal(calls.length,5);
});
// History goes through JE.core.api.plugin (h.calls); issues through ApiClient.ajax, counted separately.
for(const enabled of [false,true]){
  test(`downloads ${enabled?'enabled':'disabled'} optional sources ${enabled?'are fetched':'clear stale state without network'}`,async t=>{
    let ajaxCalls=0;const h=setup(t,{config:{DownloadsShowHistory:enabled,DownloadsPageShowIssues:enabled},ajax:async()=>{ajaxCalls++;return {results:[]};}});
    h.P.state.history=[{}];h.P.state.issues=[{}];await h.P.fetchHistory();await h.P.fetchIssues();
    assert.equal(h.P.state.history.length,0);assert.equal(h.P.state.issues.length,0);
    if(enabled){assert.ok(ajaxCalls>=1);assert.ok(h.calls.some(([path])=>path.startsWith('/arr/history')));}
    else{assert.equal(h.P.state.historyVisible,false);assert.equal(ajaxCalls,0);assert.equal(h.calls.length,0);}
  });
}
test('downloads approval uses a single non-retried mutation then refreshes permission and data',async t=>{
  let first=true;const h=setup(t,{api:async()=>{if(first){first=false;return {requests:[{id:17,requestStatus:1}],canApproveRequests:true};}return {requests:[],canApproveRequests:false};}});await h.P.fetchRequests();h.calls.length=0;h.document.body.innerHTML='<button data-request-id="17"><span class="material-icons">check</span></button>';
  h.P.handleRequestAction(h.document.querySelector('button'),'approve');await new Promise(resolve=>setImmediate(resolve));assert.equal(h.calls[0][0],'/arr/requests/17/approve');assert.deepEqual(plain(h.calls[0][1]),{method:'POST',skipRetry:true,timeoutMs:90_000});assert.equal(h.calls.length,2);assert.equal(h.P.state.canApproveRequests,false);
});
// BUG-010: a failed issue-media lookup is not cached as "no media"; the next load asks again and shows it.
test('downloads issue media that failed to load is looked up again on the next load instead of staying blank',async t=>{
  let fail=true;const lookups=[];
  const h=setup(t,{ajax:async options=>{
    if(options.url.includes('/issue'))return {results:[{id:1,media:{mediaType:'movie',tmdbId:43}}]};
    lookups.push(options.url);if(fail)throw Error('offline');return {id:43,title:'Recovered'};
  }});
  await h.P.fetchIssues();assert.equal(lookups.length,1);
  fail=false;await h.P.fetchIssues();
  assert.equal(lookups.length,2,'the failure was not remembered');
  assert.equal(h.P.state.issues[0].media.title,'Recovered');
  // A success is cached as before.
  await h.P.fetchIssues();assert.equal(lookups.length,2);
});
// Upstream 87c20b8c: a list that failed to load says so with Try again; a failed approve or decline is toasted; the
// poll interval is held to the server's range.
test('a failed downloads, requests or history load is flagged for the page and cleared by the next good load',async t=>{
  let fail=true;const h=setup(t,{api:async path=>{if(fail)throw new Error('offline');return path.startsWith('/arr/queue')?{items:[]}:path.startsWith('/arr/requests')?{requests:[]}:{items:[],visible:true};}});
  for(const source of ['downloads','requests','history'])h.expectConsoleError(`Requests Page: Failed to fetch ${source}:`);
  await h.P.loadAllData();
  assert.deepEqual([h.P.state.downloadsError,h.P.state.requestsError,h.P.state.historyError],[true,true,true]);
  fail=false;await h.P.loadAllData();
  assert.deepEqual([h.P.state.downloadsError,h.P.state.requestsError,h.P.state.historyError],[false,false,false]);
});
// (This tree acts only on a pending request it has loaded, which the caller may approve: each run loads one first.)
test('a failed approve or decline tells the user',async t=>{
  const notices=[];
  for(const action of ['approve','decline']){
    let loaded=false;
    const h=setup(t,{api:async()=>{if(!loaded){loaded=true;return {requests:[{id:17,requestStatus:1}],canApproveRequests:true};}throw Object.assign(new Error('HTTP 403'),{status:403});}});h.JE.escapeHtml=text=>text;
    await h.P.fetchRequests();
    h.expectConsoleError(`Requests Page: Failed to ${action} request 17:`);
    h.document.body.innerHTML='<button data-request-id="17"><span class="material-icons">check</span></button>';
    h.P.handleRequestAction(h.document.querySelector('button'),action);await new Promise(resolve=>setImmediate(resolve));
    notices.push(...h.notices);
  }
  assert.deepEqual(notices,['requests_approve_failed','requests_decline_failed']);
});
test('the poll interval is held to 5..300 seconds, with 30 for a missing or bad value',async t=>{
  for(const [value,expected] of [[1,5],[9999,300],[45,45],[undefined,30],['x',30]]){
    const delays=[];
    // (This tree polls only while its page container is on screen.)
    const h=setup(t,{html:'<div id="je-downloads-container"></div>',config:{DownloadsPagePollingEnabled:true,DownloadsPollIntervalSeconds:value},globals:{setInterval:(_fn,ms)=>{delays.push(ms);return 1;},clearInterval:()=>{}}});
    h.JE.core.lifecycle={register:()=>({track:x=>x,untrack:()=>{}})};
    h.load('arr/requests/requests-page-init.js');
    h.P.state.pageVisible=true;h.JE.downloadsPage.startPolling();
    assert.deepEqual(delays,[expected*1000],String(value));
  }
});

test('downloads filter and search belong to the account that chose them', async t => {
  const h = setup(t);
  Object.assign(h.P.state, { downloadsActiveTab: 'completed', downloadsSearchQuery: 'abc', downloadsSearchVisible: true });
  h.switchUser();
  assert.deepEqual([h.P.state.downloadsActiveTab, h.P.state.downloadsSearchQuery, h.P.state.downloadsSearchVisible], ['all', '', false]);
});
