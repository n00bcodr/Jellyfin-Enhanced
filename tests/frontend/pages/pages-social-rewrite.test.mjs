import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';
import {createHarness,deferred} from '../helpers/harness.mjs';
import {checkPhoneBack} from '../helpers/window-keys.mjs';
async function navigate(h,hash){const changed=new Promise(resolve=>{const listener=e=>{if(new URL(e.newURL).hash===hash){h.window.removeEventListener('hashchange',listener);resolve();}};h.window.addEventListener('hashchange',listener);});h.window.location.hash=hash;await changed;await tick();}
const movie=id=>({Id:id,Name:id,Type:'Movie',ImageTags:{Primary:'poster'},UserData:{Played:false,PlayCount:0,PlaybackPositionTicks:0}});
function setup(t,{jf,plugin,admin=false}={}) {
 let epoch=0,user='alice',server='http://one.test';const callbacks=new Map(),calls=[],toasts=[];
 const h=createHarness({html:'<main></main>',JE:{pluginConfig:{CatchUpEnabled:true,ActivityFeedEnabled:true,ActivityFeedShowWatched:true,ActivityFeedShowReviewed:true,ShowUserReviews:true},internals:{},t:()=>'',toast:m=>toasts.push(m),session:{getEpoch:()=>epoch,isCurrent:e=>e===epoch,onUserChange:(k,f)=>callbacks.set(k,f)},core:{api:{jf:async(path,options)=>{calls.push({path,options});return path==='/Users/Me'?{Policy:{IsAdministrator:admin}}:jf?jf(path,options):{Items:[movie('a'),movie('b'),movie('c')]};},plugin:async(path,options)=>{calls.push({path,options});return plugin?plugin(path,options):{items:[]};}},ui:{skeletonGridHtml:()=>''}}},apiClient:{getCurrentUserId:()=>user,getUrl:path=>{if(!path)throw Error('Url name cannot be empty');return server+path;},getImageUrl:()=>''}});
 t.after(()=>h.close());
 for(const file of ['core','styles','deck','activity','page'])h.load(`enhanced/catchup/catchup-${file}.js`);
 const S=h.JE.internals.catchUp,host=h.document.querySelector('main');
 const change=(next='bob',nextServer=server)=>{epoch++;user=next;server=nextServer;callbacks.forEach(f=>f());};
 return {...h,S,host,calls,toasts,change,render:async()=>{h.JE.catchUpPage.renderPage(host);await tick();},button:cls=>h.document.querySelector(`.je-catchup-buttons .${cls}`),top:()=>[...h.document.querySelectorAll('.je-catchup-card:not(.leaving)')].at(-1)?.item};
}
test('Catch Up generated deck progresses, persists dismissal, rewinds and watches',async t=>{
 const h=setup(t);await h.render();assert.equal(h.top().Id,'a');
 assert.deepEqual([...h.host.querySelectorAll('h1 > *')].map(part=>part.textContent),['style','Catch Up']);
 h.button('l').click();await tick();assert.equal(h.top().Id,'b');assert.ok(h.S.state.dismissed.has('a'));
 assert.match(h.window.localStorage.getItem('je-catchup-dismissed-alice:http%3A%2F%2Fone.test%2F'),/a/);
 h.button('z').click();await tick();assert.equal(h.top().Id,'a');assert.equal(h.S.state.dismissed.size,0);
 h.button('r').click();await tick();assert.equal(h.top().Id,'b');assert.ok(h.calls.some(c=>c.path==='/UserPlayedItems/a?userId=alice'&&c.options.method==='POST'));
 h.button('u').click();await tick();assert.ok(h.calls.some(c=>c.path==='/UserItems/b/Rating?userId=alice&likes=true'));
 h.button('d').click();assert.equal(h.window.location.hash,'#!/details?id=c');
});
test('Catch Up failed action reconciles and does not create a successful undo',async t=>{
 const h=setup(t,{jf:async(path,options)=>{if(options?.method)throw Error('offline');return {Items:[movie('a'),movie('b')]};}});await h.render();h.button('r').click();await tick();
 assert.equal(h.S.state.undoStack.length,0);assert.equal(h.top().Id,'b','the card that may be under a finger stays');h.button('l').click();assert.equal(h.top().Id,'a','the title is right behind it');assert.deepEqual(h.toasts,['a was not marked as watched. It is back in the pile.']);
});
test('Catch Up swipes are on screen at once and are sent behind that, each once',async t=>{
 const pending=deferred();const h=setup(t,{jf:async(path,options)=>options?.method?pending.promise:{Items:['a','b','c','d'].map(movie)}});await h.render();
 const writes=()=>h.calls.filter(c=>c.options?.method&&c.path!=='/catchup/event').map(c=>`${c.options.method} ${c.path.split('?')[0]}`);
 const tops=[];for(const key of ['r','u','r']){h.button(key).click();tops.push(h.top().Id);}
 assert.deepEqual(tops,['b','c','d'],'the next card in the task of the press');assert.equal(h.S.state.undoStack.length,3);
 await tick();await tick();assert.deepEqual(writes().sort(),['POST /UserItems/b/Rating','POST /UserPlayedItems/a','POST /UserPlayedItems/c']);
 h.button('z').click();assert.equal(h.top().Id,'c','back at once');await tick();assert.equal(writes().length,3,'Rewind waits for the swipe it takes back');
 pending.resolve({});await tick();await tick();assert.deepEqual(writes().slice(3),['DELETE /UserPlayedItems/c']);assert.equal(h.S.state.undoStack.length,2);
});
test('Catch Up swipe that is taken back before it was sent changes nothing on the server',async t=>{
 const before=deferred();const h=setup(t,{jf:async(path,options)=>options?.method?{}:path.includes('Ids=')?before.promise:{Items:[movie('a'),movie('b')]}});await h.render();
 h.button('r').click();h.button('z').click();assert.equal(h.top().Id,'a');
 before.resolve({Items:[movie('a')]});await tick();await tick();
 assert.deepEqual(h.calls.filter(c=>c.options?.method),[],'not even a line in the activity');assert.equal(h.top().Id,'a');assert.deepEqual(h.toasts,[]);
});
test('Catch Up failed swipe that was taken back meanwhile is not spoken of, and the title is there once',async t=>{
 const pending=deferred();const h=setup(t,{jf:async(path,options)=>options?.method==='POST'?pending.promise:options?.method?{}:{Items:[movie('a'),movie('b')]}});await h.render();
 h.button('r').click();await tick();h.button('z').click();pending.reject(Error('offline'));await tick();await tick();
 assert.equal(h.top().Id,'a');assert.equal([...h.document.querySelectorAll('.je-catchup-card:not(.leaving)')].filter(c=>c.item.Id==='a').length+h.S.state.queue.filter(i=>i.Id==='a').length,1);assert.deepEqual(h.toasts,[]);
});
test('Catch Up repeated mounts own one keyboard listener and singleton state',async t=>{
 const h=setup(t);const original=h.S;h.load('enhanced/catchup/catchup-core.js');assert.equal(h.JE.internals.catchUp,original);
 await h.render();await h.render();await h.render();h.document.dispatchEvent(new h.window.KeyboardEvent('keydown',{key:'ArrowRight'}));await tick();
 assert.equal(h.calls.filter(c=>c.options?.method==='POST'&&c.path.includes('/UserPlayedItems/')).length,1);
 h.host.remove();await tick();assert.equal(h.S.state.queue.length,0);
});
test('Catch Up stale initial response and old-account actions never paint or log into a new account',async t=>{
 const pending=deferred();let delayed=true;const h=setup(t,{jf:async(path,options)=>delayed?pending.promise:{Items:[movie('new')]}});
 h.JE.catchUpPage.renderPage(h.host);h.change();delayed=false;await h.render();pending.resolve({Items:[movie('private')]});await tick();assert.equal(h.top().Id,'new');assert.doesNotMatch(h.host.textContent,/private/);
 const action=deferred();h.JE.core.api.jf=async(path,opts)=>opts?.method?action.promise:{Items:[movie('next')]};h.button('r').click();h.change('carol');await h.render();action.resolve({});await tick();
 assert.equal(h.top().Id,'next');assert.equal(h.S.state.undoStack.length,0);assert.equal(h.calls.filter(c=>c.path==='/catchup/event').length,0);
});
test('Catch Up opened again while a swipe is still on its way does not show that title',async t=>{
 const pending=deferred();const h=setup(t,{jf:async(path,options)=>options?.method?pending.promise:{Items:[movie('a'),movie('b')]}});
 await h.render();h.button('r').click();await h.render();assert.equal(h.top().Id,'b');pending.resolve({});await tick();await tick();assert.equal(h.top().Id,'b');
});
test('Catch Up failure is told on another page too, and the title is there when it is opened again',async t=>{
 const pending=deferred();const h=setup(t,{jf:async(path,options)=>options?.method?pending.promise:{Items:[movie('a'),movie('b'),movie('c')]}});
 await h.render();h.button('r').click();await tick();await navigate(h,'#/details?id=other');pending.reject(Error('offline'));await tick();await tick();
 assert.deepEqual(h.toasts,['a was not marked as watched. It is back in the pile.']);
 const asked=h.calls.length;await navigate(h,'#/catchup');h.JE.catchUpPage.renderPage(h.host);assert.equal(h.top().Id,'a','there in the same task');
 assert.equal(h.calls.slice(asked).filter(c=>c.path.includes('IncludeItemTypes=Movie')).length,1,'only more titles are read, behind it');
});
for(const admin of [false,true])test(`Catch Up titles that come when the window is closed already are let go without an error, ${admin?'with':'without'} the activity panel`,async t=>{
 const late=[],more=deferred();let asked=0;const h=setup(t,{admin,jf:async()=>asked++?more.promise:{Items:[movie('a'),movie('b')]}});
 const hear=e=>late.push(String(e));process.on('unhandledRejection',hear);t.after(()=>process.off('unhandledRejection',hear));
 await h.render();assert.ok(asked>1,'more titles are on their way');assert.equal(h.document.querySelectorAll('.je-catchup-headbtns button').length>0,admin);h.close();more.resolve({Items:[movie('c')]});for(let i=0;i<4;i++)await tick();
 assert.deepEqual(late,[]);
});
test('Catch Up opened again asks once whether its titles are still unwatched, and lets those go that are not',async t=>{
 const left=deferred();let asked=0;const h=setup(t,{jf:async(path,options)=>options?.method?{}:/&Ids=[^&]*,/.test(path)?(asked++,left.promise):path.includes('Ids=')?{Items:[movie('b')]}:{Items:asked?[]:['a','b','c','d','e'].map(movie)}});
 await h.render();h.button('d').click();await navigate(h,'#!/details?id=a');await navigate(h,'#/catchup');h.JE.catchUpPage.renderPage(h.host);assert.equal(h.top().Id,'a','there in the same task');
 assert.match(h.calls.find(c=>/&Ids=[^&]*,/.test(c.path)).path,/&Ids=b,a,c,d,e&Filters=IsUnplayed&/);
 // Swiped and taken back while the question is on its way: the answer is older than that.
 h.button('l').click();h.button('r').click();h.button('z').click();h.button('z').click();assert.equal(h.top().Id,'a');
 left.resolve({Items:['c','e'].map(movie)});for(let i=0;i<4;i++)await tick();
 assert.deepEqual([h.top().Id,h.document.querySelector('.je-catchup-card.back').item.Id,h.S.state.queue.map(i=>i.Id).join()],['a','b','c,e']);assert.equal(asked,1);
});
test('Catch Up malformed list is an error, not an empty successful deck',async t=>{
 const h=setup(t,{jf:async()=>({Items:'invalid'})});await h.render();assert.match(h.document.querySelector('.je-catchup-empty').textContent,/Failed/);assert.equal(h.top(),undefined);
});
test('Catch Up failed or stale season picker never swipes replacement card',async t=>{
 const pending=deferred();const h=setup(t,{jf:async path=>path.includes('/Seasons?')?pending.promise:{Items:[{...movie('series'),Type:'Series'}]}});await h.render();h.document.querySelector('[data-mode="Series"]').click();await tick();h.button('r').click();
 await h.render();pending.resolve({Items:[{Id:'s1',Name:'One',IndexNumber:1},{Id:'s2',Name:'Two',IndexNumber:2}]});await tick();assert.equal(h.S.state.pickerOpen,false);assert.notEqual(h.document.querySelector('.je-catchup-modal').style.display,'flex');
});
test('Catch Up season selection selects predecessors and submits selected ids',async t=>{
 const h=setup(t,{jf:async(path,options)=>options?.method?{}:path.includes('/Seasons?')?{Items:[1,2,3].map(n=>({Id:`s${n}`,Name:`Season ${n}`,IndexNumber:n,ChildCount:10,UserData:{UnplayedItemCount:5}}))}:{Items:[{...movie('series'),Type:'Series'}]}});
 await h.render();h.document.querySelector('[data-mode="Series"]').click();await tick();h.button('r').click();await tick();const picks=h.document.querySelectorAll('.je-catchup-grid button');picks[1].click();assert.equal(h.document.querySelectorAll('.je-catchup-grid .on').length,2);h.document.querySelector('.je-catchup-modal .primary').click();await tick();
 assert.deepEqual(h.calls.filter(c=>c.path.includes('/UserPlayedItems/')).map(c=>c.path),['/UserPlayedItems/s1?userId=alice','/UserPlayedItems/s2?userId=alice']);
});
test('Catch Up preserves legacy dismissals once and isolates subsequent server/account state',async t=>{
 const h=setup(t);h.window.localStorage.setItem('je-catchup-dismissed-alice','["a"]');await h.render();assert.equal(h.top().Id,'b');assert.equal(h.window.localStorage.getItem('je-catchup-dismissed-alice'),'["a"]');h.change('alice','http://two.test');await h.render();assert.equal(h.top().Id,'a');h.change('alice','http://one.test');await h.render();assert.equal(h.top().Id,'b');
});
const entry=(n,type='Watched')=>({ActivityType:type,UserId:'u',UserName:'Viewer',Timestamp:n,Item:{Id:String(n),Name:`Movie ${n}`}});
// Upstream c930a60b: the feed is read whole (the server's cap of 200) and paged here, 20 rows a section at a time with
// Show more, so paging sends no request. The rewrite's type filter stays, beside upstream's user picker.
const feedReads=h=>h.calls.filter(c=>c.path.startsWith('/activity')).map(c=>c.path);
test('Activity generated assets filter by type, page with Show more and keep the filter across refresh',async t=>{
 const h=setup(t,{plugin:async()=>({items:Array.from({length:50},(_,n)=>entry(n,n%2?'Reviewed':'Watched'))})});h.load('extras/activity-page.js');await h.JE.activityPage.renderForCustomTab(h.host);
 assert.deepEqual(feedReads(h),['/activity?limit=200']);assert.equal(h.document.querySelectorAll('.je-activity-row').length,40);
 h.document.querySelector('.je-activity-more button').click();assert.equal(h.document.querySelectorAll('.je-activity-row').length,45);assert.equal(feedReads(h).length,1);
 const filter=h.document.querySelector('.je-activity-type-filter');filter.value='Reviewed';filter.dispatchEvent(new h.window.Event('change'));assert.equal(h.document.querySelectorAll('.je-activity-section:not([hidden]) .je-activity-row').length,20);
 h.document.querySelector('.je-page-refresh').click();await tick();assert.equal(filter.value,'Reviewed');assert.equal(feedReads(h).length,2);
});
test('Activity malformed response errors and pending old-account response cannot repopulate',async t=>{
 const pending=deferred();let mode='bad';const h=setup(t,{plugin:async()=>mode==='bad'?{items:{}}:pending.promise});h.load('extras/activity-page.js');await h.JE.activityPage.renderForCustomTab(h.host);assert.equal(h.document.querySelectorAll('.je-page-state[role="alert"]').length,2);
 mode='pending';const load=h.JE.activityPage.renderForCustomTab(h.host);h.change();pending.resolve({items:[entry(1)]});await load;assert.equal(h.document.querySelectorAll('.je-activity-row').length,0);assert.equal(h.host.textContent,'');
});
test('Catch Up admin filters reject out-of-order replies and normal users have no panel',async t=>{
 const pending=deferred();const h=setup(t,{admin:true,plugin:async path=>path.includes('action=')?pending.promise:{users:['Admin'],events:[]}});await h.render();h.document.querySelector('.je-catchup-headbtns button').click();await tick();assert.ok(h.document.querySelector('.je-catchup-activity'));
 h.document.querySelector('.fchips button').click();h.document.querySelector('[data-v="summary"]').click();await tick();pending.resolve({users:['Secret'],events:[]});await tick();assert.doesNotMatch(h.host.textContent,/Secret/);
 h.change();await tick();assert.equal(h.document.querySelector('.je-catchup-activity'),null);
 const normal=setup(t);await normal.render();assert.equal(normal.document.querySelector('.je-catchup-activity'),null);
});
test('Catch Up: on a phone Back closes the activity panel, and the page stays',async t=>{
 const h=setup(t,{admin:true,plugin:async()=>({users:['Admin'],events:[]})});h.window.innerWidth=400;await h.render();const toggle=async()=>{h.document.querySelector('.je-catchup-headbtns button').click();await tick();};
 const open=async()=>{if(!h.document.querySelector('.je-catchup-headbtns button'))await h.render();await toggle();};
 await checkPhoneBack(h,{open,find:()=>h.document.querySelector('.je-catchup-activity.open'),shut:toggle,opens:()=>h.JE.catchUpPage.leave()});
});
test('Catch Up feed asks for everybody at once when the chosen person was renamed',async t=>{
 let name='alice';const swipe=()=>({ts:'2026-12-24T10:00:00Z',user:name,type:'swipe',action:'watched',itemId:'a',itemName:'Seen'});
 const h=setup(t,{admin:true,plugin:async path=>{const user=new URL(path,'http://x').searchParams.get('user');return {users:[name],events:!user||user===name?[swipe()]:[]};}});await h.render();h.document.querySelector('.je-catchup-headbtns button').click();await tick();
 const people=h.document.querySelector('.je-catchup-activity select');people.value='alice';people.onchange();await tick();
 const body=()=>h.document.querySelector('.je-catchup-activity .abody');assert.equal(people.value,'alice');assert.match(body().textContent,/alice/);
 name='alicia';people.onchange();await tick();await tick();
 assert.equal(people.value,'');assert.match(body().textContent,/alicia/);assert.equal(h.calls.filter(c=>c.path.startsWith('/catchup/events')).length,4);
});
test('Catch Up partial season failure waits for every sent write before the show comes back',async t=>{
 const late=deferred();let loads=0;const h=setup(t,{jf:async(path,options)=>{if(options?.method){if(path.includes('/s1?'))throw Error('denied');return late.promise;}if(path.includes('/Seasons?'))return {Items:[1,2,3].map(n=>({Id:`s${n}`,Name:`Season ${n}`,IndexNumber:n}))};if(path.includes('ParentId='))return {Items:[]};loads++;return {Items:[{...movie('series'),Type:'Series'}]};}});
 await h.render();h.document.querySelector('[data-mode="Series"]').click();await tick();h.button('r').click();await tick();h.document.querySelectorAll('.je-catchup-grid button')[1].click();const before=loads;h.document.querySelector('.je-catchup-modal .primary').click();await tick();assert.equal(h.top(),undefined);assert.deepEqual(h.toasts,[]);late.resolve({});await tick();await tick();assert.equal(h.top().Id,'series');assert.equal(h.toasts.length,1);assert.equal(h.S.state.undoStack.length,0);assert.ok(loads>=before);
});
test('Catch Up rewind of a watched show restores only the episodes the swipe changed',async t=>{
 const user=(Played,PlayCount,PlaybackPositionTicks,LastPlayedDate)=>({Played,PlayCount,PlaybackPositionTicks,...(LastPlayedDate?{LastPlayedDate}:{})});
 const episodes={s1:[{Id:'e1',UserData:user(true,2,0,'2026-01-02T03:04:05.1234567Z')},{Id:'e2',UserData:user(false,0,5000,'2026-02-03T04:05:06Z')},{Id:'e3',UserData:user(false,0,0)}]};
 const h=setup(t,{jf:async(path,options)=>options?.method?{}:path.includes('/Seasons?')?{Items:[1,2].map(n=>({Id:`s${n}`,Name:`Season ${n}`,IndexNumber:n,ChildCount:3,UserData:{UnplayedItemCount:2}}))}:path.includes('ParentId=s1')?{Items:episodes.s1}:{Items:[{...movie('series'),Type:'Series'}]}});
 await h.render();h.document.querySelector('[data-mode="Series"]').click();await tick();h.button('r').click();await tick();h.document.querySelectorAll('.je-catchup-grid button')[0].click();h.document.querySelector('.je-catchup-modal .primary').click();await tick();await tick();
 const writes=()=>h.calls.filter(c=>c.options?.method&&/^\/User(Played)?Items\//.test(c.path)).map(c=>[c.options.method,c.path,c.options.body&&{...c.options.body}]);
 assert.deepEqual(writes(),[['POST','/UserPlayedItems/s1?userId=alice',undefined]]);
 h.button('z').click();await tick();await tick();
 // e1 was watched before the swipe and is left alone; the season itself is never marked unwatched.
 assert.deepEqual(writes().slice(1).sort(),[['DELETE','/UserPlayedItems/e3?userId=alice',undefined],['POST','/UserItems/e2/UserData?userId=alice',{Played:false,PlayCount:0,PlaybackPositionTicks:5000,LastPlayedDate:'2026-02-03T04:05:06Z'}]]);
 assert.equal(h.top().Id,'series');assert.equal(h.S.state.undoStack.length,0);
});
for(const [what,seen,most] of [['nothing of which was seen is one request',0,1],['some of which was seen sends a few at a time',3,4]])test(`Catch Up rewind of a show with 300 episodes ${what}`,async t=>{
 const blank={Played:false,PlayCount:0,PlaybackPositionTicks:0},half={...blank,PlaybackPositionTicks:5000,LastPlayedDate:'2026-02-03T04:05:06Z'};
 const episodes=Array.from({length:300},(_,i)=>({Id:`e${i}`,UserData:i<seen?half:blank}));let open=0,peak=0;const sent=[];
 const h=setup(t,{jf:async(path,options)=>{if(options?.method){sent.push(`${options.method} ${path.split('?')[0]}`);peak=Math.max(peak,++open);await tick();open--;return {};}return path.includes('ParentId=')?{Items:episodes}:{Items:[{...movie('series'),Type:'Series',ChildCount:1}]};}});
 await h.render();h.document.querySelector('[data-mode="Series"]').click();await tick();h.button('r').click();for(let i=0;i<4;i++)await tick();
 assert.equal(h.calls.some(c=>c.path.includes('/Seasons?')),false,'one season: nothing to ask');sent.length=0;peak=0;
 h.button('z').click();assert.equal(h.top().Id,'series');for(let i=0;i<400;i++)await tick();
 assert.deepEqual([peak,new Set(sent).size,sent.length],seen?[most,300,300]:[most,1,1]);if(!seen)assert.deepEqual(sent,['DELETE /UserPlayedItems/series']);
});
test('Catch Up rewind of a watched film puts its resume point back',async t=>{
 const film={...movie('a'),UserData:{Played:false,PlayCount:0,PlaybackPositionTicks:9000,LastPlayedDate:'2026-03-04T05:06:07Z'}};
 const h=setup(t,{jf:async(path,options)=>options?.method?{}:path.includes('Ids=a')?{Items:[film]}:{Items:[film,movie('b')]}});
 await h.render();h.button('r').click();await tick();await tick();assert.equal(h.top().Id,'b');h.button('z').click();await tick();await tick();
 assert.deepEqual(h.calls.filter(c=>c.options?.method&&/^\/User(Played)?Items\//.test(c.path)).map(c=>[c.options.method,c.path,c.options.body&&{...c.options.body}]),[['POST','/UserPlayedItems/a?userId=alice',undefined],['POST','/UserItems/a/UserData?userId=alice',{Played:false,PlayCount:0,PlaybackPositionTicks:9000,LastPlayedDate:'2026-03-04T05:06:07Z'}]]);
 assert.equal(h.top().Id,'a');
});
test('Catch Up failed Rewind takes the card away again and can be repeated',async t=>{
 let watched=false;const h=setup(t,{jf:async(path,options)=>{if(options?.method==='DELETE')throw Error('undo denied');if(options?.method==='POST'){watched=true;return {};}return {Items:watched?[movie('b')]:[movie('a'),movie('b')]};}});
 await h.render();h.button('r').click();await tick();h.button('z').click();await tick();assert.equal(h.top().Id,'b');assert.deepEqual(h.toasts,['Rewind did not finish for a. Press it again to go on.']);assert.equal(h.S.state.undoStack.length,1,'it can be tried again');
});
// Upstream c930a60b pages locally, so two loads overlap only across a remount; a refresh still owns nothing it started
// for an older mount.
test('Activity older refresh cannot overwrite a newer load and a failed refresh can retry',async t=>{
 const old=deferred();let calls=0,fail=false;const h=setup(t,{plugin:async()=>{calls++;if(calls===2)return old.promise;if(fail)throw Error('offline');return {items:Array.from({length:30},(_,n)=>entry(n))};}});h.load('extras/activity-page.js');await h.JE.activityPage.renderForCustomTab(h.host);
 h.document.querySelector('.je-page-refresh').click();await h.JE.activityPage.renderForCustomTab(h.host);assert.equal(h.document.querySelectorAll('.je-activity-row').length,20);old.resolve({items:[entry(999)]});await tick();assert.doesNotMatch(h.host.textContent,/Movie 999/);
 fail=true;h.document.querySelector('.je-page-refresh').click();await tick();assert.equal(h.document.querySelectorAll('.je-activity-row').length,20,'a failure takes nothing away');assert.equal(h.document.querySelector('.je-not-updated').hidden,false);
 fail=false;h.document.querySelector('.je-page-refresh').click();await tick();assert.equal(h.document.querySelectorAll('.je-activity-row').length,20);assert.notEqual(h.document.querySelector('.je-not-updated')?.hidden,false);
});
test('Activity malformed streams display an error; authorization denial alone removes section',async t=>{
 const h=setup(t,{plugin:async path=>path.includes('sessions')?{}:{items:[]}});Object.assign(h.JE.pluginConfig,{ActiveStreamsEnabled:true,ActivityFeedShowActiveStreams:true});h.load('extras/activity-page.js');await h.JE.activityPage.renderForCustomTab(h.host);assert.equal(h.document.querySelectorAll('.je-activity-section').length,3);assert.ok(h.document.querySelector('.je-page-state[role="alert"]'));
});
test('colored Activity icons retain multilingual matching and initialize/stop without duplicate watchers',async t=>{
 let subscriptions=0,teardowns=0;const h=createHarness({html:'<a href="#/dashboard/activity"><div class="MuiTypography-body1">User has successfully authenticated</div><div class="MuiAvatar-root"><svg></svg></div></a>',JE:{helpers:{onBodyMutation:()=>{subscriptions++;return {unsubscribe(){subscriptions--;}};}},core:{lifecycle:{register:()=>({track(){},teardown(){teardowns++;}})},navigation:{onNavigate:()=>()=>{}}}}});t.after(()=>h.close());h.load('extras/colored-activity-icons.js');h.JE.initializeActivityIcons();assert.equal(h.document.querySelector('.material-icons').textContent,'key');h.JE.initializeActivityIcons();assert.equal(subscriptions,1);h.JE.stopActivityIconsMonitoring();assert.equal(subscriptions,0);assert.equal(teardowns,1,'a start while it runs does nothing');
});
test('a created user gets a real Material icon in each of the fourteen languages',async t=>{
 const created=['User alice has been created',"S'ha creat l'usuari alice",'Użytkownik alice został utworzony','Benutzer alice wurde erstellt',"L'utilisateur alice a été créé",'El usuario alice ha sido creado',"L'utente alice è stato creato",'ユーザー alice が作成されました','Пользователь alice был создан','O usuário alice foi criado','Gebruiker alice is aangemaakt','사용자 alice 생성됨','Användaren alice har skapats','alice kullanıcısı oluşturuldu'];
 const h=createHarness({html:created.map(text=>`<a href="#/dashboard/activity"><div class="MuiTypography-body1">${text}</div><div class="MuiAvatar-root"><svg></svg></div></a>`).join(''),JE:{helpers:{onBodyMutation:()=>({unsubscribe(){}})},core:{lifecycle:{register:()=>({track(){},teardown(){}})},navigation:{onNavigate:()=>()=>{}}}}});t.after(()=>h.close());h.load('extras/colored-activity-icons.js');h.JE.initializeActivityIcons();
 const avatars=[...h.document.querySelectorAll('.MuiAvatar-root')];
 // "plus" is not a Material Icons name: the font has no glyph for it, so the avatar was drawn empty.
 assert.deepEqual(avatars.map(avatar=>avatar.querySelector('.material-icons')?.textContent),created.map(()=>'person_add'));
 assert.deepEqual([...new Set(avatars.map(avatar=>avatar.getAttribute('data-jellyfin-enhanced-activity-icon')))],['#2ed62eff']);
 h.JE.stopActivityIconsMonitoring();
});
test('an entry gets the icon of what happened, not of a word in a title or a shorter phrase of the same language',async t=>{
 const entries=[['alice hat die Wiedergabe von Mission Failed auf Chrome gestartet','play_arrow'],['alice has finished playing How Everything Was Updated on Chrome','check_circle'],['alice zakończył odtwarzanie Dune na Chrome','check_circle'],
  ['Trakt avinstallerades','delete'],['Gebruiker alice is verwijderd','person_remove'],['alice està descarregant Dune','download'],["S'ha expulsat a l'usuari alice",'block'],['alice ha parat de reproduir Dune a Chrome','check_circle'],['Trakt failed','error']];
 const h=createHarness({html:entries.map(([text])=>`<a href="#/dashboard/activity"><div class="MuiTypography-body1">${text}</div><div class="MuiAvatar-root"><svg></svg></div></a>`).join(''),JE:{helpers:{onBodyMutation:()=>({unsubscribe(){}})},core:{lifecycle:{register:()=>({track(){},teardown(){}})},navigation:{onNavigate:()=>()=>{}}}}});t.after(()=>h.close());h.load('extras/colored-activity-icons.js');h.JE.initializeActivityIcons();
 assert.deepEqual([...h.document.querySelectorAll('a')].map(row=>[row.querySelector('.MuiTypography-body1').textContent,row.querySelector('.material-icons')?.textContent]),entries);
 h.JE.stopActivityIconsMonitoring();
});
test('an entry whose wording is not known keeps the icon of Jellyfin',async t=>{
 const row=text=>`<a href="#/dashboard/activity"><div class="MuiTypography-body1">${text}</div><div class="MuiAvatar-root"><svg></svg></div></a>`;
 const h=createHarness({html:row('alice er oprettet')+row('User alice has been created'),JE:{helpers:{onBodyMutation:()=>({unsubscribe(){}})},core:{lifecycle:{register:()=>({track(){},teardown(){}})},navigation:{onNavigate:()=>()=>{}}}}});t.after(()=>h.close());h.load('extras/colored-activity-icons.js');h.JE.initializeActivityIcons();
 assert.deepEqual([...h.document.querySelectorAll('.MuiAvatar-root')].map(avatar=>[h.window.getComputedStyle(avatar.querySelector('svg')).display==='none',avatar.querySelector('.material-icons')?.textContent]),[[false,undefined],[true,'person_add']]);
 h.JE.stopActivityIconsMonitoring();
});
test('Catch Up rejects an old response even after returning to the original account',async t=>{
 const pending=deferred();let waiting=true;const h=setup(t,{jf:async()=>waiting?pending.promise:{Items:[movie('current')]}});h.JE.catchUpPage.renderPage(h.host);h.change();h.change('alice');waiting=false;await h.render();pending.resolve({Items:[movie('obsolete')]});await tick();assert.equal(h.top().Id,'current');
});
test('Catch Up route disposal rejects pending picker even when its host stays connected',async t=>{
 const pending=deferred();const h=setup(t,{jf:async path=>path.includes('/Seasons?')?pending.promise:{Items:[{...movie('show'),Type:'Series'}]}});await h.render();h.document.querySelector('[data-mode="Series"]').click();await tick();h.button('r').click();await navigate(h,'#/details?id=other');pending.resolve({Items:[]});await tick();assert.equal(h.document.querySelector('.je-catchup-card'),null);assert.equal(h.calls.filter(c=>c.options?.method).length,0);
});
test('Catch Up summary accepts deleted title names and malformed feed is an error',async t=>{
 const h=setup(t,{admin:true,plugin:async path=>path==='/catchup/summary'?{users:[{user:'Admin',watched:2,dismiss:1,watchlist:0,lastSeen:null}],topWatched:[{itemId:'deleted',name:null,count:2,users:['Admin']}],topDismissed:[],topWatchlisted:[]}:{events:{},users:[]}});await h.render();h.document.querySelector('.je-catchup-headbtns button').click();await tick();assert.match(h.document.querySelector('.abody').textContent,/Failed/);h.document.querySelector('[data-v="summary"]').click();await tick();assert.match(h.document.querySelector('.tops').textContent,/deleted/);assert.equal(h.document.querySelectorAll('.ucard').length,1);
});
test('Activity route change invalidates pending feed while retained host stays connected',async t=>{
 const pending=deferred();const h=setup(t,{plugin:()=>pending.promise});h.load('extras/activity-page.js');const render=h.JE.activityPage.renderForCustomTab(h.host);await navigate(h,'#/details?id=other');pending.resolve({items:[entry(10)]});await render;assert.equal(h.document.querySelectorAll('.je-activity-row').length,0);
});
test('native and custom page placements remount only the active home tab',async t=>{
 const h=setup(t);h.window.location.hash='#/home';h.host.innerHTML='<div class="jellyfinenhanced catchup"></div><div class="jellyfinenhanced activity"></div>';
 const watch=new Map(),registrations=[];h.JE.helpers={isActiveTabContainer:node=>!node.hidden,observeTabContainers:(id,selector,fn)=>watch.set(id,fn)};h.JE.nativeTabs={register:(id,title,mount)=>{registrations.push(id);const panel=h.document.createElement('aside');mount(panel);assert.equal(panel.firstElementChild.className,`jellyfinenhanced ${id}`);}};
 Object.assign(h.JE.pluginConfig,{CatchUpUseNativeTab:true,ActivityFeedUseNativeTab:true});h.load('extras/activity-page.js');
 const timers=[];h.window.setInterval=fn=>{timers.push(fn);return timers.length;};h.window.clearInterval=()=>{};
 h.load('enhanced/catchup/catchup-custom-tab.js');h.load('extras/activity-custom-tab.js');timers.forEach(fn=>fn());await tick();assert.deepEqual(registrations,['catchup','activity']);assert.ok(h.document.querySelector('#je-catchup-container-tab .je-catchup'));assert.ok(h.document.querySelector('#je-activity-container-tab .je-activity-feed'));
 const marker=h.document.querySelector('.jellyfinenhanced.catchup');const old=marker.querySelector('.je-catchup');marker.hidden=true;watch.get('catchup-custom-tab')();marker.hidden=false;watch.get('catchup-custom-tab')();await tick();assert.notEqual(marker.querySelector('.je-catchup'),old);assert.ok(marker.querySelector('.je-catchup'));
 await navigate(h,'#/details?id=a');assert.equal(h.document.querySelector('.je-catchup-card'),null);
});
test('Catch Up drag cancellation cannot send a mutation; completed drag progresses',async t=>{
 const h=setup(t);await h.render();const card=h.document.querySelector('.je-catchup-card:not(.back)');card.setPointerCapture=()=>{};
 const pointer=(type,x)=>{const e=new h.window.MouseEvent(type,{clientX:x,clientY:0,bubbles:true});Object.defineProperty(e,'pointerId',{value:1});card.dispatchEvent(e);};
 pointer('pointerdown',0);pointer('pointermove',200);pointer('pointercancel',200);await tick();assert.equal(h.calls.filter(c=>c.options?.method).length,0);assert.equal(h.top().Id,'a');pointer('pointerdown',0);pointer('pointerup',200);await tick();assert.equal(h.top().Id,'b');
});
test('Activity filtering does not disguise a failed load as a successful empty feed',async t=>{
 const h=setup(t,{plugin:async()=>({items:null})});h.load('extras/activity-page.js');await h.JE.activityPage.renderForCustomTab(h.host);const filter=h.document.querySelector('.je-activity-type-filter');filter.value='Reviewed';filter.dispatchEvent(new h.window.Event('change'));assert.equal(h.document.querySelectorAll('.je-page-state[role="alert"]').length,2);assert.equal(h.document.querySelectorAll('.je-page-state:not([role])').length,0);
});
// Upstream c930a60b: a tap opens the title, the hint describes gestures on a touch-only device, the next posters are
// fetched ahead, and Rewind history is kept per tab, never across users.
test('Catch Up tap opens the title; a press that moves or uses another button does not',async t=>{
 const h=setup(t);await h.render();const card=h.document.querySelector('.je-catchup-card:not(.back)');card.setPointerCapture=()=>{};
 const pointer=(type,x,button=0)=>{const e=new h.window.MouseEvent(type,{clientX:x,clientY:0,button,bubbles:true});Object.defineProperty(e,'pointerId',{value:1});card.dispatchEvent(e);};
 pointer('pointerdown',0,2);pointer('pointerup',0,2);assert.notEqual(h.window.location.hash,'#!/details?id=a');
 pointer('pointerdown',0);pointer('pointerup',30);assert.notEqual(h.window.location.hash,'#!/details?id=a');
 pointer('pointerdown',0);pointer('pointerup',3);assert.equal(h.window.location.hash,'#!/details?id=a');
 assert.equal(h.calls.filter(c=>c.options?.method && c.path!=='/catchup/event').length,0,'opening sends no write');
});
test('Catch Up hint describes gestures on a touch-only device and keys elsewhere',async t=>{
 const touch=setup(t);touch.window.matchMedia=q=>({matches:q==='(hover: none) and (pointer: coarse)'});await touch.render();
 assert.equal(touch.document.querySelector('.je-catchup-hint').textContent,'Swipe right = watched · left = dismiss · up = watchlist · down or tap = open');
 const mouse=setup(t);mouse.window.matchMedia=()=>({matches:false});await mouse.render();
 assert.match(mouse.document.querySelector('.je-catchup-hint').textContent,/Backspace = rewind/);
});
test('Catch Up fetches the next posters ahead, each once',async t=>{
 const h=setup(t,{jf:async()=>({Items:['a','b','c','d','e'].map(movie)})});const loaded=[];
 h.window.Image=class{set src(v){loaded.push(v);}};
 await h.render();h.button('l').click();await tick();
 assert.deepEqual(loaded,['c','d','e'].map(id=>`http://one.test/Items/${id}/Images/Primary`));
});
test('Catch Up goes back to the other tab at once, and reads one ahead when its button is reached',async t=>{
 const h=setup(t,{jf:async path=>path.includes('IncludeItemTypes=Series')?{Items:['s1','s2'].map(id=>({...movie(id),Type:'Series'}))}:{Items:['a','b','c'].map(movie)}});await h.render();h.button('l').click();assert.equal(h.top().Id,'b');
 const tab=mode=>h.document.querySelector(`[data-mode="${mode}"]`),lists=()=>h.calls.filter(c=>c.path.includes('IncludeItemTypes')).length;
 tab('Series').dispatchEvent(new h.window.Event('pointerenter'));await tick();const read=lists();
 tab('Series').click();assert.equal(h.top().Id,'s1','read before it was pressed');tab('Movie').click();assert.equal(h.top().Id,'b','as it was left');
 assert.equal(h.document.querySelectorAll('.je-catchup-card:not(.leaving)').length,2);assert.equal(lists(),read+2,'only what comes after is read');
 await tick();h.window.dispatchEvent(new h.window.Event('je-hidden-content-changed'));tab('Series').click();assert.equal(h.top(),undefined,'hidden titles changed: the list is read again');
});
test('Catch Up picker is there with the press and fills when the seasons are known',async t=>{
 const seasons=deferred();const h=setup(t,{jf:async(path,options)=>options?.method?{}:path.includes('/Seasons?')?seasons.promise:{Items:[{...movie('show'),Type:'Series',ChildCount:2}]}});await h.render();h.document.querySelector('[data-mode="Series"]').click();await tick();
 h.button('r').click();const modal=h.document.querySelector('.je-catchup-modal');assert.equal(modal.style.display,'flex');assert.match(modal.textContent,/show/);assert.equal(modal.querySelector('.primary').disabled,true);
 seasons.resolve({Items:[1,2].map(n=>({Id:`s${n}`,Name:'S',IndexNumber:n}))});await tick();assert.equal(modal.querySelectorAll('.je-catchup-grid button').length,2);
 modal.querySelector('.ghost').click();h.button('r').click();assert.equal(modal.querySelectorAll('.je-catchup-grid button').length,2,'at once the second time');assert.equal(h.calls.filter(c=>c.path.includes('/Seasons?')).length,1);
});
test('Catch Up keeps Rewind history per tab and drops it for another user',async t=>{
 const h=setup(t);await h.render();
 h.button('l').click();await tick();assert.equal(h.S.state.undoStack.length,1);
 h.document.querySelector('[data-mode="Series"]').click();await tick();assert.equal(h.S.state.undoStack.length,0);
 h.document.querySelector('[data-mode="Movie"]').click();await tick();assert.equal(h.S.state.undoStack.length,1);
 h.button('z').click();await tick();assert.equal(h.top().Id,'a');assert.equal(h.S.state.undoStack.length,0);
 h.button('l').click();await tick();assert.equal(h.S.state.undoStack.length,1);
 h.change();await h.render();assert.equal(h.S.state.undoStack.length,0);
});
test('Catch Up rewind that finishes after a tab switch is spent: rewinding again does not repeat it',async t=>{
 const pending=deferred();let undos=0;const h=setup(t,{jf:async(path,options)=>{if(options?.method==='DELETE'){undos++;return pending.promise;}if(path.includes('Filters=IsNotFolder'))return {Items:[{Id:path.match(/Ids=(\w+)/)?.[1],UserData:{Played:false,PlayCount:0,PlaybackPositionTicks:0}}]};return {Items:[movie('a'),movie('b'),movie('c')]};}});
 await h.render();h.button('u').click();await tick();assert.equal(h.S.state.undoStack.length,1);
 h.button('z').click();await tick();h.document.querySelector('[data-mode="Series"]').click();pending.resolve({});await tick();await tick();
 h.document.querySelector('[data-mode="Movie"]').click();await tick();await tick();
 assert.equal(h.S.state.undoStack.length,0);h.button('z').click();await tick();assert.equal(undos,1);
});
