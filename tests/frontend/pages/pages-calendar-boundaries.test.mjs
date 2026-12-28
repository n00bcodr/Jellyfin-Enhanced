import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,deferred,plain} from '../helpers/harness.mjs';
import {installJellyfinRouter} from '../helpers/jellyfin-router.mjs';
import {liveFixture} from '../helpers/live.mjs';
import {advance,settle,until} from '../helpers/runtime/clock.mjs';
const entries=['styles','data','render-events','render-views','actions','init'];
function setup(t, api=async()=>({events:[]}), more={}) {
 let epoch=0,server='one';const resets=new Map(),lives=new Map();
 const h=createHarness({url:'http://jellyfin.test/web/index.html#/home',JE:{currentSettings:{},pluginConfig:{CalendarPageEnabled:true},
 session:{getEpoch:()=>epoch,isCurrent:e=>e===epoch,getServerId:()=>server,userScopedKey:k=>`${k}:u`,onUserChange:(k,f)=>{resets.set(k,f);return()=>resets.delete(k);}},
 t:k=>k,escapeHtml:v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),cdn:{selfhst:p=>'https://icons.test/'+p},
 helpers:{onNavigate:()=>()=>{},onSidebarRebuilt:()=>()=>{},isActiveTabContainer:el=>el.isConnected&&!el.closest('.hide')},
 core:{api:{plugin:api},ui:{injectCss:()=>{},skeletonGridHtml:()=>'<div>loading</div>'},lifecycle:{register:key=>{
 if(lives.has(key))return lives.get(key);const resources=[];const life={track:r=>(resources.push(r),r),untrack:r=>{const i=resources.indexOf(r);if(i>=0)resources.splice(i,1);},teardown:()=>{for(const f of resources.splice(0))f();},addListener:(el,type,fn,capture)=>{el.addEventListener(type,fn,capture);resources.push(()=>el.removeEventListener(type,fn,capture));}};lives.set(key,life);return life;
 }}},...more}});
 t.after(()=>{for(const l of lives.values())l.teardown();h.close();});
 for(const entry of entries)h.load(`arr/calendar/calendar-page-${entry}.js`);
 return {...h,P:h.JE.internals.calendarPage,change:(s=server)=>{epoch++;server=s;resets.forEach(f=>f());},lives};
}
const event=(id,date='2026-03-08')=>({id,title:id,releaseDate:date,type:'Series',source:'Sonarr',releaseType:'Episode',seasonNumber:1,episodeNumber:1});
test('generated assets retain one shared owner when data is evaluated twice',t=>{
 const h=setup(t);const state=h.P.state;state.events=[event('one')];h.load('arr/calendar/calendar-page-data.js');assert.equal(h.P.state,state);assert.equal(state.events[0].id,'one');
});
test('server-scoped preferences migrate once and filters reload after identity switches',t=>{
 const h=setup(t);h.window.localStorage.setItem('je.calendar.showUnmonitored:u','true');h.P.loadSettings();assert.equal(h.P.state.settings.showUnmonitored,true);
 h.P.state.activeFilters.add('Episode');h.P.saveFilters();assert.equal(h.window.localStorage.getItem('je.calendar.showUnmonitored:u'),null);
 h.change('two');h.P.loadSettings();assert.equal(h.P.state.settings.showUnmonitored,false);assert.equal(h.P.state.activeFilters.size,0);
 h.change('one');h.P.loadSettings();assert.equal(h.P.state.settings.showUnmonitored,true);assert.deepEqual([...h.P.state.activeFilters],['Episode']);
});
test('overlapping refresh rejects old events and old completion rendering',async t=>{
 const slow=deferred();let count=0;const h=setup(t,()=>++count===1?slow.promise:Promise.resolve({events:[event('new')]}));h.P.state.currentDate=new Date(2026,2,8,12);
 const old=h.P.loadAllData();await h.P.loadAllData();slow.resolve({events:[event('old')]});await old;
 assert.equal(h.P.state.events[0].id,'new');assert.equal(h.P.state.isLoading,false);assert.match(h.document.body.textContent,/new/);assert.equal(h.document.querySelector('[data-event-id=old]'),null);
});
test('after a change of the spoiler guard no month read before it is shown, not even one still on its way',async t=>{
 const late=deferred(),answers=[{events:[event('who-did-it')]},late.promise];const h=setup(t,async()=>answers.shift()??{events:[event('guarded')]});
 h.JE.initializeCalendarPage();const range=[new Date(2026,2,1),new Date(2026,2,31,23,59,59,999)],guard=()=>h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed'));
 await h.P.fetchCalendarEvents(...range,'missing');assert.equal(h.P.showRange(...range),true);
 guard();assert.equal(h.P.showRange(...range),false);
 const reading=h.P.fetchCalendarEvents(...range,'missing');guard();late.resolve({events:[event('later')]});await reading;
 assert.deepEqual(Array.from(h.P.state.events,({id})=>id),['guarded'],'asked for again, not left empty');
});
/** The calendar at its address, with the titles that Sonarr knows in `known`; `asked` counts the months read. */
function opened(t,known,settling=false) {
 const seen={known,settling,asked:0,errors:[]};
 const h=setup(t,async path=>{if(!path.includes('/arr/calendar'))return {results:[]};seen.asked++;return {events:seen.known.map(id=>event(id)),settling:seen.settling,errors:seen.errors};});
 h.P.state.currentDate=new Date(2026,2,8,12);h.JE.initializeCalendarPage();
 return {...h,seen,open(){h.window.location.hash='#/calendar';h.JE.calendarPage.showPage();},async shows(title){await settle();await until(()=>h.document.getElementById('je-calendar-container')?.textContent.includes(title),`the calendar never showed ${title}`);}, // (settle: waiting jumps to the next timer, which is the next look)
  added:(write='add')=>h.document.dispatchEvent(new h.window.CustomEvent('je-arr-touched',{detail:{itemId:'a',write}}))};
}
test('a title added elsewhere is asked for the next time the calendar opens, and at once while it is open',async t=>{
 const h=opened(t,['Known']);h.open();await h.shows('Known');await settle();const first=h.seen.asked;
 h.JE.calendarPage.hidePage();h.open();await settle();assert.equal(h.seen.asked,first,'nothing happened: the months are known');h.JE.calendarPage.hidePage();
 h.seen.known=['Known','Added'];h.added();await settle();assert.equal(h.seen.asked,first,'nobody looks at it');
 h.open();await h.shows('Added');
 h.seen.known=['Known','Added','Later'];h.added();await h.shows('Later');await settle();
 const asked=h.seen.asked;h.added('auto');h.added('grab');await settle();assert.equal(h.seen.asked,asked,'a search or a download changes no date');
});
test('an addition that ends while the calendar is still being read is asked for anew, not answered by the read before it',async t=>{
 // As core/api does it: a read of an address that is still being read joins it, unless it asks not to.
 const running=new Map(),before=deferred();let known=['Known'],asked=0;
 const h=setup(t,(path,options)=>{if(!path.includes('/arr/calendar'))return Promise.resolve({results:[]});
  if(!options?.skipCache&&running.has(path))return running.get(path);
  const events=known.map(id=>event(id)),answer=asked++===0?before.promise.then(()=>({events})):Promise.resolve({events});running.set(path,answer);return answer;});
 h.P.state.currentDate=new Date(2026,2,8,12);h.JE.initializeCalendarPage();h.window.location.hash='#/calendar';h.JE.calendarPage.showPage();await settle();
 known=['Known','Added'];h.document.dispatchEvent(new h.window.CustomEvent('je-arr-touched',{detail:{itemId:'a',write:'add'}}));before.resolve();
 await until(()=>h.document.getElementById('je-calendar-container')?.textContent.includes('Added'),'the calendar never showed what was added');
});
test('whoever stays on the calendar right after two additions sees each as soon as Sonarr has read it in',async t=>{
 const h=opened(t,['Known'],true);h.open();await h.shows('Known');await settle();
 h.seen.known=['Known','Added'];await advance(5_000);await h.shows('Added');
 h.seen.known=['Known','Added','Second'];await advance(10_000);await h.shows('Second');
});
test('a series that Sonarr takes long to read in still comes by itself, and the looking has an end',async t=>{
 const h=opened(t,['Known'],true);h.open();await h.shows('Known');await settle();const first=h.seen.asked;
 await advance(5_000);const look=h.seen.asked-first;assert.ok(look>0);await advance(25_000);assert.equal(h.seen.asked-first,2*look,'two looks in half a minute');
 h.seen.known=['Known','Added'];await advance(10_000);await h.shows('Added');
 const other=opened(t,['Known'],true);other.open();await other.shows('Known');await settle();
 await advance(40_000);other.seen.settling=false;await advance(60_000);const asked=other.seen.asked;await advance(300_000);assert.equal(other.seen.asked,asked,'the server expects nothing any more');
 const stuck=opened(t,['Known'],true);stuck.open();await stuck.shows('Known');await advance(200_000);const looked=stuck.seen.asked;await advance(600_000);assert.equal(stuck.seen.asked,looked,'a server that never stops expecting is not asked for ever');
});
test('a look for what was added takes nothing off the calendar when Sonarr fails in it, also in the last one',async t=>{
 const h=opened(t,['Film','Series'],true);h.open();await h.shows('Series');await settle();const first=h.seen.asked;
 Object.assign(h.seen,{known:['Film'],settling:false,errors:[{instanceName:'Sonarr',reason:'timeout'}]});await advance(5_000);await settle();
 assert.ok(h.seen.asked>first,'it looked');await h.shows('Series');
 Object.assign(h.seen,{known:['Film','Series','Added'],errors:[]});await advance(10_000);await h.shows('Added');
});
test('in Plugin Pages, a calendar that was left is not looked at again',async t=>{
 const h=opened(t,['Known'],true),page=h.document.createElement('div');page.innerHTML='<div id="je-calendar-container"></div>';h.document.body.append(page);
 h.JE.calendarPage.renderPage();void h.JE.calendarPage.refresh();await h.shows('Known');await settle();
 const first=h.seen.asked;await advance(5_000);assert.ok(h.seen.asked>first,'somebody is looking at it');
 page.classList.add('hide');const left=h.seen.asked;await advance(200_000);assert.equal(h.seen.asked,left);
});
test('malformed responses show an error instead of a successful empty calendar',async t=>{
 const h=setup(t,async()=>({events:[{...event('bad'),hasFile:'true'}]}));await h.P.loadAllData();assert.equal(h.P.state.events.length,0);assert.match(h.document.querySelector('[role=alert]').textContent,/calendar_load_failed/);assert.equal(h.document.querySelector('.je-calendar-empty'),null);
});
test('failed requests remain retryable and never install a partial pagination result',async t=>{
 let calls=0,fail=true;const h=setup(t,async()=>{calls++;if(fail&&calls===2)throw Error('offline');return {requests:[{type:'tv',tmdbId:7}],totalPages:fail?2:1};});h.JE.pluginConfig.JellyseerrEnabled=true;
 await h.P.ensureRequestData();assert.equal(h.P.state.requestedLoaded,false);assert.equal(h.P.state.requestedItems.size,0);assert.ok(h.P.state.requestError);
 fail=false;await h.P.ensureRequestData();assert.equal(h.P.state.requestedLoaded,true);assert.deepEqual([...h.P.state.requestedItems],['tv:7']);assert.equal(h.P.state.requestError,null);
});
test('request pagination stops on a server switch',async t=>{
 const slow=deferred();let calls=0;const h=setup(t,()=>{calls++;return slow.promise;});h.JE.pluginConfig.JellyseerrEnabled=true;
 const run=h.P.ensureRequestData();h.change('two');slow.resolve({requests:[],totalPages:8});await run;assert.equal(calls,1);assert.equal(h.P.state.requestedLoaded,false);
});
test('civil dates and DST boundaries hold in UTC, New York and Perth',t=>{
 const previousTimezone=process.env.TZ;
 try {
  for(const timezone of ['UTC','America/New_York','Australia/Perth']) {
   process.env.TZ=timezone;
   const h=setup(t),dateOnly=event('date-only');
   assert.equal(h.P.eventHasTime(dateOnly),false);
   assert.deepEqual(Object.keys(h.P.groupEventsByDate([dateOnly])),['2026-03-08'],timezone);
   const timestamped=event('timestamped','2026-03-08T01:00:00Z');
   assert.deepEqual(Object.keys(h.P.groupEventsByDate([timestamped])),[timezone==='America/New_York'?'2026-03-07':'2026-03-08'],timezone);
   for(const [date,hours] of [[new Date(2026,2,8,12),timezone==='America/New_York'?23:24],[new Date(2026,10,1,12),timezone==='America/New_York'?25:24]]) {
    const range=h.P.getRangeForView(date,'day');
    assert.equal(range.start.getHours(),0,timezone);assert.equal(range.end.getHours(),23,timezone);
    assert.equal(range.end-range.start+1,hours*60*60*1000,timezone);
   }
  }
 } finally {
  if(previousTimezone===undefined)delete process.env.TZ;else process.env.TZ=previousTimezone;
 }
});
// What Shoko gives no air time for and Radarr's releases are days, an air time is a moment. In Santiago the clocks go forward at midnight on 6 September 2026: that day begins at 1:00.
for(const zone of ['America/New_York','Europe/London','Australia/Perth','Pacific/Auckland','America/Santiago'])test(`a release without an air time stands on its day, under Today and without a clock, in ${zone}`,async t=>{
 const before=process.env.TZ;t.after(()=>{if(before===undefined)delete process.env.TZ;else process.env.TZ=before;});process.env.TZ=zone;
 const shoko=(id,date)=>({...event(id,date),source:'Shoko',releaseType:'Anime'}),film={...event('film','2026-09-06T00:00:00.0000000Z'),type:'Movie',source:'Radarr',releaseType:'DigitalRelease'};
 const h=setup(t,async()=>({events:[shoko('anime','2026-09-06'),film,shoko('aired','2026-09-06T15:30:00.0000000Z'),shoko('monday','2026-08-31'),shoko('first','2026-09-01')]}));
 const Real=h.window.Date,noon=new Real(2026,8,6,12).getTime();h.window.Date=class extends Real{constructor(...args){if(args.length)super(...args);else super(noon);}};
 h.P.state.currentDate=new Real(noon);await h.P.loadAllData();h.P.state.settings.firstDayOfWeek='Monday';
 const row=id=>h.document.querySelector(`[data-event-id=${id}]`),clock=/\d:\d\d/;
 for(const view of ['day','week','month','agenda']){
  h.P.setViewMode(view);await settle();
  for(const id of ['anime','film']){
   assert.ok(row(id),`${id} is in the ${view}`);assert.doesNotMatch(row(id).textContent,clock,`${id} in the ${view}`);
   if(view==='day')assert.equal(row(id).closest('.je-calendar-hour-row').querySelector('.je-calendar-hour-label').textContent,'calendar_all_day');
   else if(view==='agenda')assert.match(row(id).closest('.je-calendar-agenda-row').textContent,/Sun, Sep 6/);
   else assert.equal(row(id).closest('.je-calendar-today')?.querySelector('.je-calendar-day-number').textContent,'6',`${id} is under Today in the ${view}`);
  }
  // The first day shown has its releases too when the view was opened on the day the clocks change.
  const start={week:['monday','31'],month:['first','1']}[view];
  if(start)assert.equal(row(start[0])?.closest('.je-calendar-day').querySelector('.je-calendar-day-number').textContent,start[1],`the first day of the ${view}`);
 }
 assert.match(row('aired').textContent,clock,'an air time is shown');
});
test('episode collapsing follows local day and expands via the generated click handler',t=>{
 const h=setup(t);h.P.loadSettings();const events=[event('one','2026-03-08T23:30:00-04:00'),{...event('two','2026-03-08T23:45:00-04:00'),title:'one',episodeNumber:2}];h.P.state.events=events;
 const grouped=h.P.collapseEpisodes(events);assert.equal(grouped.length,1);assert.equal(grouped[0].groupMembers.length,2);
 h.P.state.expandedGroups.add(grouped[0].groupKey);assert.equal(h.P.collapseEpisodes(events).length,2);
});
test('delayed provider navigation cannot cross account switch',async t=>{
 const slow=deferred();const h=setup(t,()=>slow.promise);h.P.state.events=[{...event('one'),hasFile:true,tmdbId:7}];
 h.document.body.innerHTML='<div class="je-calendar-card" data-event-id="one"></div>';h.document.addEventListener('click',h.P.handleEventClick);h.document.querySelector('.je-calendar-card').click();
 h.change();slow.resolve('private-item');await new Promise(r=>setImmediate(r));assert.equal(h.window.location.hash,'#/home');
});
test('custom target disappearance invalidates pending data and teardown removes navigation listeners',async t=>{
 const slow=deferred();const h=setup(t,()=>slow.promise);h.JE.calendarPage.initialize();const target=h.document.createElement('div');h.document.body.appendChild(target);h.JE.calendarPage.renderForCustomTab(target);target.remove();
 slow.resolve({events:[event('stale')]});await new Promise(r=>setImmediate(r));assert.equal(h.P.state.events.length,0);
 h.lives.get('arr-calendar-page').teardown();h.window.history.replaceState(null,'','#/calendar');h.window.dispatchEvent(new h.window.HashChangeEvent('hashchange'));assert.equal(h.P.state.pageVisible,false);
});
test('custom/native tab watcher moves the page into a replaced tab, invalidates inactive views and disposes resources',async t=>{
 const h=setup(t);h.JE.pluginConfig.CalendarUseNativeTab=true;let reconcile,stops=0,registered=0;
 h.JE.nativeTabs={register:(id,title,mount)=>{registered++;const panel=h.document.createElement('div');h.document.body.appendChild(panel);mount(panel);}};
 h.JE.helpers.observeTabContainers=(id,selector,callback)=>{reconcile=callback;return{teardown:()=>stops++};};
 h.load('arr/calendar/calendar-custom-tab.js');await new Promise(r=>setImmediate(r));assert.equal(registered,1);assert.ok(h.P.state._customTabContainer?.isConnected);
 const first=h.P.state._customTabContainer;first.parentElement.remove();reconcile();assert.equal(h.P.state._customTabContainer,null);
 const replacement=h.document.createElement('div');replacement.className='jellyfinenhanced calendar';h.document.body.appendChild(replacement);reconcile();await new Promise(r=>setImmediate(r));assert.equal(h.P.state._customTabContainer,first,'what it had drawn');assert.equal(first.parentElement,replacement);
 h.window.history.replaceState(null,'','#/details?id=x');reconcile();assert.equal(h.P.state._customTabContainer,null);
 h.lives.get('arr-calendar-custom-owner').teardown();assert.equal(stops,1);
});
test('UI teardown and reinitialization retains identity invalidation',t=>{
 const h=setup(t);h.JE.calendarPage.initialize();h.lives.get('arr-calendar-page').teardown();h.JE.calendarPage.initialize();h.P.state.events=[event('private')];h.change();assert.equal(h.P.state.events.length,0);
});
test('logout and return to the same server rejects a prior session continuation',async t=>{
 const slow=deferred();const h=setup(t,()=>slow.promise);const pending=h.P.fetchCalendarEvents(new Date(),new Date());h.change();h.change();h.P.state.events=[event('current')];slow.resolve({events:[event('old')]});assert.equal(await pending,null);assert.equal(h.P.state.events[0].id,'current');
});
test('interrupted preference migration preserves legacy data for retry',t=>{
 const h=setup(t);const storage=h.window.localStorage;storage.setItem('je.calendar.collapseEpisodes:u','false');const prototype=Object.getPrototypeOf(storage),original=prototype.setItem;prototype.setItem=()=>{throw new Error('quota');};
 h.P.loadSettings();assert.equal(storage.getItem('je.calendar.collapseEpisodes:u'),'false');prototype.setItem=original;
 h.P.loadSettings();assert.equal(h.P.state.settings.collapseEpisodes,false);assert.equal(storage.getItem('je.calendar.collapseEpisodes:u'),null);assert.equal(storage.getItem('je.calendar.collapseEpisodes:u:server:one'),'false');
});
test('in-app navigation to the calendar keeps it over the router\'s Page not found page by hash or router, and leaving still hides it',async t=>{
 const h=setup(t);const router=installJellyfinRouter(h);h.JE.calendarPage.initialize();
 await router.go('#/calendar');assert.deepEqual(router.seen(),{visible:['je-calendar-page'],title:'calendar_title'});
 await router.go('#/home');assert.deepEqual(router.seen(),{visible:['indexPage'],title:'Home'});
 await router.push('#/calendar');assert.deepEqual(router.seen(),{visible:['je-calendar-page'],title:'calendar_title'});
 await router.push('#/home');assert.deepEqual(router.seen(),{visible:['indexPage'],title:'Home'});
});
test('weekday names and dates follow the language chosen in Jellyfin Enhanced, and the controls are translated',async t=>{
 // The browser runs in English; the user picked German in Jellyfin Enhanced.
 const h=setup(t,async()=>({events:[event('one','2026-03-10')]}));h.JE.core.mediaLanguage={uiLocale:()=>'de',dateLocale:()=>'de'};h.P.state.currentDate=new Date(2026,2,10);
 const de=(date,options)=>new Intl.DateTimeFormat('de',options).format(date);
 await h.P.loadAllData();
 Object.assign(h.P.state,{viewMode:'month',currentDate:new Date(2026,2,10)});h.P.state.settings.firstDayOfWeek='Monday';h.P.renderPage();
 const weekdays=[...h.document.querySelectorAll('.je-calendar-weekday')].map(e=>e.textContent);
 assert.deepEqual(weekdays,[2,3,4,5,6,7,8].map(d=>de(new Date(2026,1,d),{weekday:'short'})),'Monday first, in German');
 assert.equal(h.P.formatRangeLabel(),de(new Date(2026,2,10),{month:'long',year:'numeric'}));
 assert.deepEqual([...h.document.querySelectorAll('.je-calendar-filter-btn, .je-calendar-filter-invert')].map(b=>b.textContent.trim()),['calendar_filter_any','calendar_filter_all','calendar_filter_not']);
 h.P.state.viewMode='agenda';h.P.renderPage();
 assert.match(h.document.body.textContent,new RegExp(de(new Date(2026,2,10),{month:'short',day:'numeric'}).replace('.','\\.')));
 h.P.state.error='calendar_load_failed';h.P.state.events=[];h.P.renderPage();
 assert.equal(h.document.querySelector('[role=alert] button').textContent,'calendar_retry');
});
// The caller's requests decide what the Requests filter and "Force Only Requested Items" show.
function requested(t){
 const all=[event('First'),event('Second')].map((e,i)=>({...e,tmdbId:i+1}));const own=[1];const reads=[];let answer=async()=>({requests:own.map(tmdbId=>({type:'tv',tmdbId})),totalPages:1});
 const h=setup(t,async path=>{if(!path.startsWith('/arr/requests'))return {events:all};reads.push(path);return answer();});
 Object.assign(h.JE.pluginConfig,{JellyseerrEnabled:true,CalendarForceOnlyRequested:true});h.P.state.pageVisible=true;
 h.P.state.currentDate=new Date(2026,2,8,12);
 let now=1e12;h.window.Date.now=()=>now;
 return {...h,own,reads,wait:seconds=>{now+=seconds*1000;},answers:next=>{answer=next;},shown:()=>['First','Second'].filter(title=>h.document.body.textContent.includes(title))};
}
const turn=()=>new Promise(resolve=>setImmediate(resolve));
test('a title requested elsewhere appears when the calendar loads again; the old set stays until then',async t=>{
 const h=requested(t);await h.P.loadAllData();assert.deepEqual(h.shown(),['First']);
 h.wait(60);h.own.push(2);const list=deferred();h.answers(()=>list.promise);
 await h.P.loadAllData();
 assert.equal(h.reads.length,2);assert.deepEqual(h.shown(),['First'],'the page does not wait for the list');
 list.resolve({requests:[{type:'tv',tmdbId:1},{type:'tv',tmdbId:2}],totalPages:1});await turn();
 assert.deepEqual(h.shown(),['First','Second']);
});
test('going through the months quickly reads the requests once',async t=>{
 const h=requested(t);await h.P.loadAllData();
 for(let i=0;i<5;i++){h.wait(1);await h.P.loadAllData();}
 assert.equal(h.reads.length,1);
});
test('requests that cannot be read again keep what was known and say so, and are asked for on the next load',async t=>{
 const h=requested(t),said=()=>h.document.querySelectorAll('.je-not-updated:not([hidden])').length;await h.P.loadAllData();assert.equal(said(),0);
 h.wait(60);h.answers(async()=>{throw Error('offline');});await h.P.loadAllData();await turn();
 assert.deepEqual(h.shown(),['First']);assert.equal(h.document.querySelector('[role=alert]'),null);assert.equal(said(),1);assert.match(h.document.querySelector('.je-not-updated').textContent,/requests_requests_load_failed/);
 h.own.push(2);h.answers(async()=>({requests:h.own.map(tmdbId=>({type:'tv',tmdbId})),totalPages:1}));await h.P.loadAllData();await turn();
 assert.deepEqual(h.shown(),['First','Second']);assert.equal(said(),0);
 h.wait(60);h.answers(async()=>{throw Object.assign(Error('not linked'),{status:404});});await h.P.loadAllData();await turn();
 assert.deepEqual(h.shown(),[],'whoever has no account at Seerr any more has no requests');assert.ok(h.document.querySelector('[role=alert]'));
});
test('turning the Requests filter on reads the requests again',async t=>{
 const h=requested(t);h.JE.pluginConfig.CalendarForceOnlyRequested=false;
 await h.P.loadAllData();h.P.toggleFilter('Requests');await turn();assert.deepEqual(h.shown(),['First']);
 h.P.toggleFilter('Requests');h.wait(60);h.own.push(2);h.P.toggleFilter('Requests');await turn();
 assert.equal(h.reads.length,2);assert.deepEqual(h.shown(),['First','Second']);
});
test('"Show Requested Only (Default)" only chooses the filter for someone who has not chosen',async t=>{
 const h=requested(t);Object.assign(h.JE.pluginConfig,{CalendarForceOnlyRequested:false,CalendarShowOnlyRequested:true});
 await h.P.loadAllData();assert.deepEqual([...h.P.state.activeFilters],['Requests']);
 h.P.toggleFilter('Requests');await h.P.shiftPeriod('next');await turn();await h.P.shiftPeriod('previous');await turn();
 assert.deepEqual([...h.P.state.activeFilters],[],'next and previous keep it off');assert.deepEqual(h.shown(),['First','Second']);
 h.P.state.filtersRestored=false;h.P.loadSettings();
 assert.deepEqual([...h.P.state.activeFilters],[],'so does a page reload');
 h.change('two');h.P.loadSettings();assert.deepEqual([...h.P.state.activeFilters],['Requests'],'another account starts with the default');
});
// Each saved filter with the setting of the administrator that offers it.
for(const [filter,settings,label] of [['Watchlist',{CalendarHighlightFavorites:true},'calendar_watchlist'],['Watched',{CalendarHighlightWatchedSeries:true},'calendar_watched'],['Anime',{ShokoConfigured:true},'calendar_anime'],
 ['Requests',{JellyseerrEnabled:true},'requests_requests']]) {
 test(`the filter ${filter} counts only while the administrator offers it, and is on again when it comes back`,async t=>{
  const {live,change}=liveFixture(),names=Object.keys(settings);
  const h=setup(t,async path=>path.startsWith('/arr/requests')?{requests:[],totalPages:1}:{events:[event('one'),{...event('film'),releaseType:'DigitalRelease'}]},{live,pluginConfig:{CalendarPageEnabled:true,...settings}});
  const shown=()=>['one','film'].filter(id=>h.document.querySelector(`[data-event-id="${id}"]`));
  const on=()=>[...h.document.querySelectorAll('.je-calendar-legend-item.active')].map(el=>el.textContent).filter(text=>!text.includes('calendar_collapse_episodes')).map(text=>text.trim().split(/\s+/).pop());
  const admin=(offers)=>{for(const name of names)h.JE.pluginConfig[name]=offers;};
  h.P.state.currentDate=new Date(2026,2,8,12);h.JE.initializeCalendarPage();h.window.location.hash='#/calendar';h.JE.calendarPage.showPage();await settle();
  h.P.toggleFilter(filter);assert.deepEqual([on(),shown()],[[label],[]],'nothing here is of that kind');
  // Taken away and given back while the page is open.
  admin(false);change({config:names});await settle();
  assert.deepEqual([on(),shown()],[[],['one','film']],'without its button the filter does not count');
  h.P.toggleFilter('Episode');assert.deepEqual([on(),shown()],[['calendar_episode'],['one']]);
  assert.equal(h.document.querySelector('[data-filter-mode=all]').disabled,true,'one filter is on, not two');
  h.P.toggleFilter('Episode');assert.deepEqual(shown(),['one','film']);
  // The next page load finds what was saved.
  h.P.state.activeFilters.clear();h.P.state.filtersRestored=false;await h.P.openRange();assert.deepEqual(shown(),['one','film']);
  admin(true);change({config:names});await settle();
  assert.deepEqual([on(),shown()],[[label],[]],'offered again, it is on as it was left');
 });
}
test('"Force Only Requested Items" does not lose the filter Requests somebody had chosen',async t=>{
 const h=requested(t);h.JE.pluginConfig.CalendarForceOnlyRequested=false;await h.P.loadAllData();h.P.toggleFilter('Requests');
 h.JE.pluginConfig.CalendarForceOnlyRequested=true;await h.P.loadAllData();assert.deepEqual([...h.P.state.activeFilters],[]);h.P.toggleFilter('Available');h.P.toggleFilter('Available');
 h.JE.pluginConfig.CalendarForceOnlyRequested=false;await h.P.loadAllData();assert.deepEqual([...h.P.state.activeFilters],['Requests']);
});
test('the default "Show Requested Only" is not saved as a choice while "Force Only Requested Items" hides its button',async t=>{
 const h=requested(t);h.JE.pluginConfig.CalendarShowOnlyRequested=h.JE.pluginConfig.CalendarForceOnlyRequested=true;await h.P.loadAllData();
 h.JE.pluginConfig.CalendarForceOnlyRequested=false;await h.P.loadAllData();assert.deepEqual([...h.P.state.activeFilters],['Requests'],'nobody has chosen anything: the default counts');
 h.JE.pluginConfig.CalendarForceOnlyRequested=true;await h.P.loadAllData();h.P.toggleFilter('Episode');
 h.JE.pluginConfig.CalendarShowOnlyRequested=h.JE.pluginConfig.CalendarForceOnlyRequested=false;
 await h.P.loadAllData();assert.deepEqual([...h.P.state.activeFilters],['Episode']);
 h.P.state.activeFilters.clear();h.P.state.filtersRestored=false;h.P.loadSettings();assert.deepEqual([...h.P.state.activeFilters],['Episode'],'nor after a page reload');
});
test('"Show Requested Only (Default)" hides nothing while Seerr is off, and is nobody\'s choice then',async t=>{
 const h=setup(t,async()=>({events:[event('one')]})),config=h.JE.pluginConfig;Object.assign(config,{CalendarShowOnlyRequested:true,JellyseerrEnabled:false});h.P.state.currentDate=new Date(2026,2,8,12);
 await h.P.loadAllData();assert.ok(h.document.querySelector('[data-event-id=one]'));
 h.P.toggleFilter('Available');h.P.toggleFilter('Available');
 Object.assign(config,{CalendarShowOnlyRequested:false,JellyseerrEnabled:true});h.P.state.activeFilters.clear();h.P.state.filtersRestored=false;await h.P.loadAllData();
 assert.deepEqual([...h.P.state.activeFilters],[],'nobody pressed Requests');
});
test('every filter of the calendar is a button that says whether it is on, and keeps the focus when the page is drawn anew',async t=>{
 const h=setup(t,async()=>({events:[event('one')]}));h.JE.pluginConfig.ShokoConfigured=true;h.JE.pluginConfig.JellyseerrEnabled=true;h.JE.calendarPage=h.P;h.P.state.currentDate=new Date(2026,2,8,12);h.P.state.settings.highlightFavorites=h.P.state.settings.highlightWatchedSeries=true;
 await h.P.loadAllData();h.P.setViewMode('month');await turn();
 const legend=()=>[...h.document.querySelectorAll('.je-calendar-legend-item')],filter=name=>legend().find(el=>el.textContent.includes(name));
 assert.ok(legend().length>=8);assert.deepEqual(legend().filter(el=>el.tagName!=='BUTTON'),[]);
 assert.equal(filter('calendar_episode').getAttribute('aria-pressed'),'false');
 filter('calendar_episode').focus();h.P.toggleFilter('Episode');
 assert.equal(filter('calendar_episode').getAttribute('aria-pressed'),'true');assert.equal(h.document.activeElement,filter('calendar_episode'));
 h.document.querySelector('.je-calendar-mode-btn[data-mode=cards]').focus();h.P.setDisplayMode('cards');
 const cards=h.document.querySelector('.je-calendar-mode-btn[data-mode=cards]');assert.equal(h.document.activeElement,cards);assert.equal(cards.getAttribute('aria-pressed'),'true');
 for(const button of h.document.querySelectorAll('button'))assert.ok(button.getAttribute('aria-label')||[...button.querySelectorAll('[aria-hidden=true]')].reduce((text,icon)=>text.replace(icon.textContent,''),button.textContent).trim(),button.outerHTML);
});
test('unfolding and folding the episodes of a day leaves the focus on its arrow',async t=>{
 const h=setup(t,async()=>({events:[1,2,3].map(n=>({...event('e'+n),title:'Show',episodeNumber:n}))}));h.P.state.currentDate=new Date(2026,2,8,12);await h.P.loadAllData();
 for(const view of ['month','agenda']){
  h.P.setViewMode(view);await turn();
  const arrow=()=>h.document.querySelector('.je-calendar-group-toggle');
  for(const [open,shown] of [['true',3],['false',1]]){
   // The arrow stands in the first episode of a folded group and in the last one of an unfolded group.
   arrow().focus();h.P.handleEventClick({target:arrow(),preventDefault(){},stopPropagation(){},stopImmediatePropagation(){}});
   assert.equal(arrow().getAttribute('aria-expanded'),open);assert.equal(h.document.querySelectorAll('[data-row][data-event-id]').length,shown);
   assert.equal(h.document.activeElement,arrow(),`${view}, ${open==='true'?'unfolded':'folded'}`);
  }
 }
});
test('the page follows the arrow of a day\'s episodes when it was pressed with a key, and stays where it is under a finger',async t=>{
 const h=setup(t,async()=>({events:[1,2,3].map(n=>({...event('e'+n),title:'Show',episodeNumber:n}))})),followed=[];h.P.state.currentDate=new Date(2026,2,8,12);await h.P.loadAllData();h.P.setViewMode('agenda');await turn();
 h.window.HTMLElement.prototype.scrollIntoView=function(where){followed.push([this,where.block]);};h.document.addEventListener('click',h.P.handleEventClick,true);
 const press=detail=>{const arrow=h.document.querySelector('.je-calendar-group-toggle');arrow.focus();arrow.dispatchEvent(new h.window.MouseEvent('click',{bubbles:true,cancelable:true,detail}));return h.document.querySelector('.je-calendar-group-toggle');};
 press(1);assert.equal(h.document.querySelectorAll('[data-row][data-event-id]').length,3);assert.deepEqual(followed,[]);
 press(1);const arrow=press(0);assert.equal(followed.length,1);assert.equal(followed[0][0],arrow);assert.equal(followed[0][1],'nearest');
});
test('a calendar entry opens with Enter on its title, in every view',async t=>{
 const h=setup(t,async()=>({events:[event('one')]}));h.P.state.currentDate=new Date(2026,2,8,12);await h.P.loadAllData();
 for(const [view,look] of [['month','list'],['month','cards'],['week','list'],['agenda','list']]){
  h.P.state.settings.displayMode=look;h.P.setViewMode(view);await turn();h.P.renderPage();
  const title=h.document.querySelector('[data-event-id=one] [role=link]');assert.ok(title,`${view} ${look}`);assert.equal(title.tabIndex,0);assert.equal(title.textContent,'one');assert.match(title.getAttribute('onkeydown'),/Enter.*this\.click\(\)/);
 }
});
