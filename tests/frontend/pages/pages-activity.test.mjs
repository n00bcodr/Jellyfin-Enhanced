import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as nextTurn} from 'node:timers/promises';
import {createHarness,deferred} from '../helpers/harness.mjs';
function setup(t,{config={},api=async()=>({items:[]})}={}){
  const calls=[];const timers=new Map();let timerId=0;
  const h=createHarness({html:'<main></main>',JE:{pluginConfig:{ActivityFeedEnabled:true,ActivityFeedShowWatched:true,ActivityFeedShowReviewed:true,ShowUserReviews:true,...config},t:()=>'',core:{api:{plugin:async path=>{calls.push(path);return api(path);}},ui:{skeletonGridHtml:()=>''}}},apiClient:{getImageUrl:(id,options)=>`http://jellyfin.test/Images/${id}/${options.type}`}});
  h.window.setInterval=fn=>{timers.set(++timerId,fn);return timerId;};h.window.clearInterval=id=>timers.delete(id);
  // Upstream c930a60b's core/page-chrome.js is folded into the page here (features/shared/page-chrome.ts).
  t.after(()=>h.close());h.load('extras/activity-page.js');
  return {...h,calls,timers,host:h.document.querySelector('main'),P:h.JE.activityPage};
}
const entry=(type,name,timestamp=0)=>({ActivityType:type,UserId:'u',UserName:'<img src=x>',Timestamp:timestamp,Item:{Id:name,Name:name},Content:'<script>unsafe</script>',Rating:3.5});

test('activity disabled module registers nothing and makes no requests',t=>{
  const h=setup(t,{config:{ActivityFeedEnabled:false}});assert.equal(h.P,undefined);assert.equal(h.calls.length,0);
});
test('activity renders separated watch and chronological review/favorite sections with escaped data',async t=>{
  const h=setup(t,{api:async()=>({items:[{...entry('Watched','Partial'),Progress:0.42},{...entry('Watched','Complete'),Completed:true},entry('Reviewed','Older',100),entry('Favorited','Newer',200),entry('Ignored','Ignore')]})});
  await h.P.renderForCustomTab(h.host);
  assert.deepEqual([...h.document.querySelectorAll('h1 > *')].map(n=>n.textContent),['history','Activity']);
  assert.deepEqual([...h.document.querySelectorAll('.je-activity-item-name')].map(n=>n.textContent),['Partial','Complete','Newer','Older']);
  assert.equal(h.document.querySelector('script'),null);assert.equal(h.document.querySelector('.je-activity-user').textContent,'<img src=x>');
  assert.equal(h.document.querySelectorAll('.je-activity-progress-fill').length,1);
  assert.equal(h.document.querySelector('.je-activity-progress-fill').style.width,'42%');
  h.document.querySelector('.je-activity-item-name').click();assert.equal(h.window.location.hash,'#!/details?id=Partial');
});
test('activity escapes user and item names in every section, active streams included',async t=>{
  const hostile=label=>`<img src=x data-from="${label}"><script>${label}</script>`;
  const row=(type,label,extra={})=>({ActivityType:type,UserId:'u',UserName:hostile(`${label}-user`),Timestamp:0,Item:{Id:label,Name:hostile(`${label}-item`)},...extra});
  const session={UserId:'u',UserName:hostile('stream-user'),PlayState:{PositionTicks:50},NowPlayingItem:{Id:'stream',Name:hostile('stream-item'),RunTimeTicks:100}};
  const h=setup(t,{config:{ActiveStreamsEnabled:true,ActivityFeedShowActiveStreams:true},api:async path=>path==='/active-streams/sessions'?[session]
    :{items:[row('Watched','partial',{Progress:0.5}),row('Watched','complete',{Completed:true}),row('Reviewed','review',{Rating:4,Content:'fine'}),row('Favorited','favorite')]}});
  await h.P.renderForCustomTab(h.host);
  assert.equal(h.document.querySelectorAll('.je-activity-section').length,3);
  assert.equal(h.document.querySelector('img[data-from]'),null);assert.equal(h.document.querySelector('script'),null);
  const labels=['stream','partial','complete','review','favorite'];
  assert.deepEqual([...h.document.querySelectorAll('.je-activity-user')].map(n=>n.textContent),labels.map(label=>hostile(`${label}-user`)));
  assert.deepEqual([...h.document.querySelectorAll('.je-activity-item-name')].map(n=>n.textContent),labels.map(label=>hostile(`${label}-item`)));
  h.P.stopPolling();
});
test('activity empty and failed responses show explicit state and refresh recovers',async t=>{
  let failing=true;const h=setup(t,{api:async()=>{if(failing)throw Error('offline');return {items:[]};}});
  await h.P.renderForCustomTab(h.host);assert.equal(h.document.querySelectorAll('.je-page-state[role="alert"]').length,2);
  failing=false;h.document.querySelector('.je-page-refresh').click();await nextTurn();
  assert.equal(h.document.querySelectorAll('.je-page-state[role="alert"]').length,0);assert.equal(h.document.querySelectorAll('.je-page-state').length,2);
  assert.equal(h.document.querySelector('.je-page-refresh').getAttribute('aria-disabled'),null);
});
test('activity feed that could not be read offers Try again, which loads it',async t=>{
  let failing=true;const h=setup(t,{api:async()=>{if(failing)throw Object.assign(Error('500'),{status:500});return {items:[entry('Watched','Back')]};}});
  await h.P.renderForCustomTab(h.host);
  const retry=[...h.document.querySelectorAll('.je-page-state[role="alert"] button')];
  assert.deepEqual(retry.map(button=>button.textContent),['Try again','Try again'],'one in each section');
  failing=false;retry[0].click();await nextTurn();
  assert.deepEqual([...h.document.querySelectorAll('.je-activity-item-name')].map(n=>n.textContent),['Back']);
  assert.equal(h.document.querySelector('.je-page-state[role="alert"]'),null);
});
test('activity refresh coalesces repeated clicks while response is pending',async t=>{
  const pending=deferred();let loads=0;const h=setup(t,{api:async()=>{loads++;return loads===1?{items:[]}:pending.promise;}});
  await h.P.renderForCustomTab(h.host);const button=h.document.querySelector('.je-page-refresh');button.focus();button.click();button.click();
  assert.equal(loads,2);assert.deepEqual([button.disabled,button.getAttribute('aria-disabled')],[false,'true'],'off, with the focus still on it');pending.resolve({items:[]});await nextTurn();assert.equal(button.getAttribute('aria-disabled'),null);
});
test('activity active stream polling ignores idle sessions and cleans up when remounted or detached',async t=>{
  const h=setup(t,{config:{ActiveStreamsEnabled:true,ActivityFeedShowActiveStreams:true,ActivityFeedShowWatched:false,ActivityFeedShowReviewed:false},api:async()=>[{UserName:'Idle'},{UserId:'u',UserName:'Viewer',PlayState:{IsPaused:true,PositionTicks:200},NowPlayingItem:{Id:'movie',Name:'Movie',RunTimeTicks:100}}]});
  await h.P.renderForCustomTab(h.host);assert.equal(h.document.querySelectorAll('.je-activity-row').length,1);assert.match(h.host.textContent,/paused watching/);assert.equal(h.document.querySelector('.je-activity-progress-fill').style.width,'100%');
  assert.equal(h.timers.size,1);await h.P.renderForCustomTab(h.host);assert.equal(h.timers.size,1);
  h.host.remove();[...h.timers.values()][0]();assert.equal(h.timers.size,0);
});
test('activity stopped pending initial load cannot restart its poller',async t=>{
  const pending=deferred();const h=setup(t,{config:{ActiveStreamsEnabled:true,ActivityFeedShowActiveStreams:true,ActivityFeedShowWatched:false,ActivityFeedShowReviewed:false},api:()=>pending.promise});
  const render=h.P.renderForCustomTab(h.host);h.P.stopPolling();pending.resolve([]);await render;assert.equal(h.timers.size,0);
});
test('activity unauthorized active streams removes section and never polls',async t=>{
  const h=setup(t,{config:{ActiveStreamsEnabled:true,ActivityFeedShowActiveStreams:true,ActivityFeedShowWatched:false,ActivityFeedShowReviewed:false},api:async()=>{throw {status:403};}});
  await h.P.renderForCustomTab(h.host);assert.equal(h.document.querySelector('.je-activity-section'),null);assert.equal(h.timers.size,0);
});
// Upstream c930a60b: the whole feed in one read, paged here 20 at a time under day headings, a user picker, and how a
// live stream plays.
test('activity asks for the whole feed, groups rows by day and pages them with Show more',async t=>{
  const now=Date.now();const items=Array.from({length:25},(_,i)=>({ActivityType:'Watched',UserId:'u',UserName:'Pat',Timestamp:now-i*60000,Item:{Id:'i'+i,Name:'Item '+i},Completed:true}));
  const h=setup(t,{api:async()=>({items})});
  await h.P.renderForCustomTab(h.host);
  assert.ok(h.calls.includes('/activity?limit=200'));
  assert.equal(h.document.querySelectorAll('.je-activity-row').length,20);
  assert.ok(h.document.querySelector('.je-activity-day'));
  h.document.querySelector('.je-activity-more button').click();
  assert.equal(h.document.querySelectorAll('.je-activity-row').length,25);
  assert.equal(h.document.querySelector('.je-activity-more'),null);
  assert.equal(h.document.activeElement,h.document.querySelectorAll('.je-activity-row')[20],'on the last page focus lands on the first new row');
});
test('Show more only appends: earlier rows stay, and focus lands on the next button instead of the page top',async t=>{
  const now=Date.now();const items=Array.from({length:45},(_,i)=>({ActivityType:'Watched',UserId:'u',UserName:'Pat',Timestamp:now-i*60000,Item:{Id:'i'+i,Name:'Item '+i},Completed:true}));
  const h=setup(t,{api:async()=>({items})});
  await h.P.renderForCustomTab(h.host);
  const first=h.document.querySelector('.je-activity-row');
  h.document.querySelector('.je-activity-more button').click();
  assert.equal(h.document.querySelector('.je-activity-row'),first,'the first row is the same node');
  assert.equal(h.document.querySelectorAll('.je-activity-row').length,40);
  assert.ok(h.document.activeElement.classList.contains('je-activity-row'),'focus lands on the first new row, not the page top');
  assert.equal(h.document.querySelectorAll('.je-activity-more').length,1);
});
test('activity user filter appears for two or more people and narrows both sections',async t=>{
  const row=(u,n,type='Watched')=>({ActivityType:type,UserId:u,UserName:n,Timestamp:1,Item:{Id:n,Name:'T-'+n},Completed:true});
  const h=setup(t,{api:async()=>({items:[row('a','Ann'),row('b','Bob'),row('b','Bob','Favorited')]})});
  await h.P.renderForCustomTab(h.host);
  const select=h.document.querySelector('.je-activity-filter');assert.equal(select.hidden,false);
  assert.equal(select.parentElement,h.document.querySelector('.je-page-refresh').parentElement,'beside the refresh button');
 select.value='b';select.dispatchEvent(new h.window.Event('change'));
  assert.deepEqual([...h.document.querySelectorAll('.je-activity-user')].map(n=>n.textContent),['Bob','Bob']);
  const one=setup(t,{api:async()=>({items:[row('a','Ann')]})});await one.P.renderForCustomTab(one.host);
  assert.equal(one.document.querySelector('.je-activity-filter').hidden,true);
});
test('activity stream row says how it plays, where, and how long is left',async t=>{
  const session={UserId:'u',UserName:'Pat',Client:'Web',DeviceName:'Chrome',PlayState:{PositionTicks:0,PlayMethod:'Transcode'},TranscodingInfo:{IsVideoDirect:false},NowPlayingItem:{Id:'m',Name:'Movie',RunTimeTicks:36000000000}};
  const h=setup(t,{config:{ActiveStreamsEnabled:true,ActivityFeedShowActiveStreams:true,ActivityFeedShowWatched:false,ActivityFeedShowReviewed:false},api:async()=>[session]});
  await h.P.renderForCustomTab(h.host);
  assert.equal(h.document.querySelector('.je-activity-meta').textContent,'Transcoding · Web · Chrome · 1h 00m left');
  h.P.stopPolling();
});
// Upstream 4effcf59: a live session's item is Jellyfin's own (ParentIndexNumber / IndexNumber), not a logged entry.
test('activity active streams name an episode with its season and episode, and a movie by its name', async t => {
  const stream = (name, item) => ({ UserId: 'u', UserName: name, PlayState: { PositionTicks: 10 }, NowPlayingItem: { RunTimeTicks: 100, ...item } });
  const h = setup(t, { config: { ActiveStreamsEnabled: true, ActivityFeedShowActiveStreams: true, ActivityFeedShowWatched: false, ActivityFeedShowReviewed: false }, api: async () => [
    stream('Viewer', { Id: 'ep', Type: 'Episode', Name: 'Chapter One', SeriesName: 'Final Space', SeriesId: 'show', ParentIndexNumber: 1, IndexNumber: 2 }),
    stream('Other', { Id: 'special', Type: 'Episode', Name: 'The Special', SeriesName: 'Final Space', SeriesId: 'show' }),
    stream('Third', { Id: 'movie', Type: 'Movie', Name: 'Crash' }),
  ] });
  await h.P.renderForCustomTab(h.host);
  assert.deepEqual([...h.document.querySelectorAll('.je-activity-item-name')].map(n => n.textContent), ['Final Space - S1:E2 - Chapter One', 'Final Space', 'Crash']);
  h.P.stopPolling();
});
