import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness, deferred, plain} from '../helpers/harness.mjs';

function setup(t, extra = {}) {
  let epoch = 0;
  let change;
  const requests = [];
  const notices = [];
  const h = createHarness({JE: {
    currentSettings: {}, pluginConfig: {}, t: (key, params) => key + (params ? JSON.stringify(params) : ''),
    session: {userScopedKey: key => `${key}:user-${epoch}`, onUserChange: (_key, fn) => {change = fn;}, getEpoch: () => epoch, isCurrent: e => epoch === e},
    core: {api: {plugin: async (...args) => {requests.push(args); return {};}}},
    toast: text => notices.push(text), ...extra
  }});
  t.after(() => h.close());
  h.load('arr/calendar/calendar-page-data.js');
  return {...h, P: h.JE.internals.calendarPage, requests, notices, switchUser: () => {epoch++; change();}};
}

test('calendar migrates legacy preference once and isolates subsequent users', t => {
  const h = setup(t);
  h.window.localStorage.setItem('je.calendar.showUnmonitored', 'true');
  h.P.loadSettings();
  assert.equal(h.P.state.settings.showUnmonitored, true);
  assert.equal(h.window.localStorage.getItem('je.calendar.showUnmonitored'), null);
  // User 0 keeps the non-default true, so reading its key after the switch would show.
  assert.equal(h.window.localStorage.getItem('je.calendar.showUnmonitored:user-0'), 'true');
  h.switchUser(); h.P.loadSettings();
  assert.equal(h.P.state.settings.showUnmonitored, false);
  h.P.setStoredShowUnmonitored(false);
  assert.equal(h.window.localStorage.getItem('je.calendar.showUnmonitored:user-1'), 'false');
  assert.equal(h.window.localStorage.getItem('je.calendar.showUnmonitored:user-0'), 'true');
});

test('calendar mandatory requests filter cannot be bypassed by inverted interactive filters', t => {
  const h = setup(t, {pluginConfig: {CalendarForceOnlyRequested: true, CalendarShowOnlyRequested: true}});
  const s = h.P.state;
  s.activeFilters.add('Requests'); h.P.loadSettings();
  assert.equal(s.activeFilters.has('Requests'), false);
  s.requestedItems.add('tv:42');
  const events = [
    {id:'requested', type:'Series',tmdbId:42, releaseType:'Episode'},
    {id:'other', type:'Movie',tmdbId:42, releaseType:'DigitalRelease'},
    {id:'unmonitored', type:'Series',tmdbId:42,monitored:false},
  ];
  assert.deepEqual(plain(h.P.filterEvents(events)).map(x=>x.id), ['requested']);
  s.activeFilters.add('Available'); s.filterInvert = true;
  assert.deepEqual(plain(h.P.filterEvents(events)).map(x=>x.id), ['requested']);
});

test('calendar any/all filters honor favorites, watched, availability and library access', t => {
  const h = setup(t); h.P.loadSettings(); const s = h.P.state;
  s.userDataMap.set('a', {isFavorite:true,isWatched:false});
  s.userDataMap.set('b', {isFavorite:false,isWatched:true});
  // 'upcoming' has no Jellyfin item yet (not in any library), so the access check must keep it.
  const events = [{id:'a',itemId:'1',hasFile:true},{id:'b',itemId:'2'}, {id:'denied',itemId:'3',hasFile:true},{id:'upcoming'}];
  s.activeFilters.add('Watchlist'); s.activeFilters.add('Available');
  assert.deepEqual(plain(h.P.filterEvents(events)).map(x=>x.id), ['a']);
  s.activeFilters.add('Watched');
  assert.deepEqual(plain(h.P.filterEvents(events)).map(x=>x.id), ['a','b']);
  s.filterMatchMode='all'; assert.equal(h.P.filterEvents(events).length,0);
  s.activeFilters.clear(); assert.deepEqual(plain(h.P.filterEvents(events)).map(x=>x.id), ['a','b','upcoming']);
});

test('calendar errors are escaped, deduplicated and shown again after recovery', async t => {
  const error = {source:'<img>',instanceName:'" onmouseover="bad',reason:"<script>alert('x')</script>"};
  let data = {events:[null,{}, {id:'ok',releaseDate:'2026-02-01'}],errors:[error]};
  const h = setup(t,{core:{api:{plugin:async()=>data}}});
  const start = new Date('2026-02-01'); const end = new Date('2026-02-28');
  await h.P.fetchCalendarEvents(start,end); await h.P.fetchCalendarEvents(start,end);
  assert.equal(h.P.state.events.length,1); assert.equal(h.notices.length,1);
  assert.ok(!h.notices[0].includes('<script>')); assert.ok(h.notices[0].includes('&lt;script&gt;'));
  data={events:[],errors:[]}; await h.P.fetchCalendarEvents(start,end);
  data={errors:[error]}; await h.P.fetchCalendarEvents(start,end); assert.equal(h.notices.length,2);
  h.expectConsoleError('Calendar Page: Failed to fetch calendar events: Error: offline');
  h.JE.core.api.plugin=async()=>{throw Error('offline');};
  assert.equal(await h.P.fetchCalendarEvents(start,end),null); assert.equal(h.P.state.events.length,0);
});

test('calendar events, instance errors and failures from before an account switch never reach the new account', async t => {
  const late=[deferred(),deferred()]; let calls=0;
  const fresh={events:[{id:'b-event',releaseDate:'2026-02-02'}]};
  const h=setup(t,{core:{api:{plugin:()=>{calls++; return calls===1?late[0].promise:calls===3?late[1].promise:Promise.resolve(fresh);}}}});
  const start=new Date('2026-02-01'); const end=new Date('2026-02-28');
  h.P.state.events=[{id:'a-event',releaseDate:'2026-02-01'}]; h.P.state.userDataMap.set('a-event',{isFavorite:true});
  const lateSuccess=h.P.fetchCalendarEvents(start,end); h.switchUser();
  assert.equal(h.P.state.events.length,0); assert.equal(h.P.state.userDataMap.size,0);
  await h.P.fetchCalendarEvents(start,end);
  late[0].resolve({events:[{id:'a-private',releaseDate:'2026-02-03'}],errors:[{source:'Sonarr',instanceName:'A only',reason:'down'}]});
  assert.equal(await lateSuccess,null);
  assert.deepEqual(plain(h.P.state.events).map(x=>x.id),['b-event']); assert.equal(h.notices.length,0);
  h.expectConsoleError('Calendar Page: Failed to fetch calendar events: Error: offline');
  const lateFailure=h.P.fetchCalendarEvents(start,end); h.switchUser();
  await h.P.fetchCalendarEvents(start,end);
  late[1].reject(new Error('offline')); assert.equal(await lateFailure,null);
  assert.deepEqual(plain(h.P.state.events).map(x=>x.id),['b-event']);
  assert.equal(h.P.state.error,null);
});

// Upstream 87c20b8c (its loadError flag): this tree's state.error, shown with Try again, says the load failed.
test('a failed calendar load is flagged for the page and cleared by the next good load', async t => {
  let fail=true;
  const h=setup(t,{core:{api:{plugin:async()=>{if(fail)throw new Error('offline');return {events:[]};}}}});
  h.expectConsoleError('Calendar Page: Failed to fetch calendar events: Error: offline');
  await h.P.fetchCalendarEvents(new Date('2026-02-01'),new Date('2026-02-28'));
  assert.equal(h.P.state.error,'calendar_load_failed');
  fail=false; await h.P.fetchCalendarEvents(new Date('2026-02-01'),new Date('2026-02-28'));
  assert.equal(h.P.state.error,null);
});

for (const outcome of ['resolve','reject']) {
  test(`a calendar month ${outcome==='resolve'?'with the marks of':'that failed for'} the user before keeps the new account map`, async t => {
    const pending=deferred(); const h=setup(t);
    h.JE.core.api.plugin=()=>pending.promise;
    if (outcome==='reject') h.expectConsoleError('Calendar Page: Failed to fetch calendar events: Error: offline');
    h.P.state.settings.highlightFavorites=true;
    const run=h.P.fetchCalendarEvents(new Date('2026-02-01'),new Date('2026-02-28')); await new Promise(resolve=>setImmediate(resolve)); h.switchUser();
    h.P.state.userDataMap.set('new',{isFavorite:true});
    if (outcome==='resolve') pending.resolve({events:[{id:'old',title:'Old',releaseDate:'2026-02-02'}],userData:[{id:'old',isFavorite:true}]}); else pending.reject(new Error('offline'));
    await run;
    assert.deepEqual([...h.P.state.userDataMap.keys()],['new']);
  });
}

test('calendar requests paginate, normalize type, deduplicate and load only once', async t => {
  const calls=[];
  const h=setup(t,{pluginConfig:{JellyseerrEnabled:true},core:{api:{plugin:async path=>{
    calls.push(path); return {totalPages:2,requests: calls.length===1 ? [{type:'TV',tmdbId:7},{type:'tv',tmdbId:7},{type:'movie'}] : [{type:'Movie',tmdbId:8}]};
  }}}});
  await h.P.ensureRequestData(); await h.P.ensureRequestData();
  assert.deepEqual([...h.P.state.requestedItems],['tv:7','movie:8']);
  assert.equal(calls.length,2); assert.equal(new URL(calls[1],'http://test').searchParams.get('skip'),'200');
  assert.equal(new URL(calls[0],'http://test').searchParams.get('userOnly'),'true');
  // The next user starts empty and loads their own requests.
  h.switchUser();
  assert.equal(h.P.state.requestedItems.size,0); assert.equal(h.P.state.requestedLoaded,false);
  await h.P.ensureRequestData(); assert.equal(calls.length,4);
});

test('calendar asks only for the keys of its own requests on every page', async t => {
  const calls=[];
  const h=setup(t,{pluginConfig:{JellyseerrEnabled:true},core:{api:{plugin:async path=>{
    calls.push(new URL(path,'http://test')); return {totalPages:2,requests:[{type:'movie',tmdbId:calls.length}]};
  }}}});
  await h.P.ensureRequestData();
  assert.deepEqual(calls.map(u=>u.pathname),['/arr/requests','/arr/requests']);
  assert.deepEqual(calls.map(u=>u.searchParams.get('fields')),['keys','keys']);
  assert.deepEqual(calls.map(u=>u.searchParams.get('filter')),[null,null]);
  assert.deepEqual([...h.P.state.requestedItems],['movie:1','movie:2']);
});

test('calendar pending requests cannot install previous account state', async t => {
  const pending=deferred(); let calls=0;
  const h=setup(t,{pluginConfig:{JellyseerrEnabled:true},core:{api:{plugin:()=>++calls===1?pending.promise:Promise.resolve({requests:[{type:'movie',tmdbId:2}]})}}});
  const run=h.P.ensureRequestData(); h.switchUser();
  // The previous user's in-flight load must not block the new user's.
  assert.equal(h.P.state.requestedLoading,false);
  await h.P.ensureRequestData(); assert.equal(calls,2);
  assert.deepEqual([...h.P.state.requestedItems],['movie:2']);
  pending.resolve({requests:[{type:'movie',tmdbId:1}]}); await run;
  assert.deepEqual([...h.P.state.requestedItems],['movie:2']);
});

test('calendar Shoko lookup tries episode then series after a missing match and supports series preference', async t=>{
  const calls=[]; const h=setup(t,{core:{api:{plugin:async path=>{calls.push(new URL(path,'http://test')); if(calls.length===1) throw {status:404}; return 'series-id';}}}});
  const event={type:'Series',shokoEpisodeId:10,shokoSeriesId:20};
  assert.equal(await h.P.searchFromProviders(event),'series-id');
  assert.equal(calls[0].searchParams.get('providers[Shoko Episode]'),'10');
  assert.equal(calls[0].searchParams.get('types'),'Episode');
  assert.equal(calls[1].searchParams.get('types'),'Series');
  calls.length=0;
  await h.P.searchFromProviders(event,{preferSeries:true});
  assert.equal(calls.length,1); assert.equal(calls[0].searchParams.get('types'),'Series');
  assert.equal(await h.P.searchFromProviders({}),null);
});

// items/by-providers answers 400 "No provider ids supplied or no items found" when nothing matches.
test('calendar episode missing from the library falls back to its series on the server not-found answer', async t=>{
  const calls=[]; const h=setup(t,{core:{api:{plugin:async path=>{
    const url=new URL(path,'http://test'); calls.push(url);
    if(url.searchParams.get('types')==='Episode') throw Object.assign(new Error('HTTP 400'),{name:'HttpError',status:400,responseText:'No provider ids supplied or no items found'});
    return 'series-id';
  }}}});
  assert.equal(await h.P.searchFromProviders({type:'Series',episodeTvdbId:999999991,tvdbId:71663}),'series-id');
  assert.deepEqual(calls.map(c=>c.searchParams.get('types')),['Episode','Series']);
});

test('calendar load failures and instance errors are shown from the translations', async t => {
  let answer = () => { throw new Error('offline'); };
  const h = setup(t, {t: (key, params) => key + (params ? JSON.stringify(params) : ''), core: {api: {plugin: async () => answer()}}});
  h.expectConsoleError(/Failed to fetch calendar events/);
  await h.P.fetchCalendarEvents(new Date('2026-11-01'), new Date('2026-11-30'));
  assert.equal(h.P.state.error, 'calendar_load_failed');
  answer = () => ({events: [], errors: [{source: 'Sonarr', instanceName: 'Main', reason: 'HTTP 500'}]});
  await h.P.fetchCalendarEvents(new Date('2026-11-01'), new Date('2026-11-30'));
  assert.equal(h.P.state.error, 'calendar_sources_failed');
  assert.deepEqual(h.notices, ['calendar_instance_failed{"source":"Sonarr","name":"Main","reason":"HTTP 500"}']);
  // Titles hidden only because nobody could check them are no failed source, and get their own sentence.
  answer = () => ({events: [], errors: [{source: 'Seerr', instanceName: 'Seerr', reason: 'some titles could not be checked', code: 'titles_unchecked'}]});
  await h.P.fetchCalendarEvents(new Date('2026-11-01'), new Date('2026-11-30'));
  assert.equal(h.P.state.error, 'titles_unchecked');
  assert.equal(h.notices.at(-1), 'titles_unchecked');
  // The server tells nobody but an administrator which source failed and why: one sentence for the rest, on the page and once as a notice.
  h.notices.length = 0;
  answer = () => ({events: [], errors: [{reason: 'not for you', code: 'sources_unavailable'}, {source: 'Seerr', instanceName: 'Seerr', reason: 'some titles could not be checked', code: 'titles_unchecked'}]});
  await h.P.fetchCalendarEvents(new Date('2026-11-01'), new Date('2026-11-30'));
  await h.P.fetchCalendarEvents(new Date('2026-11-01'), new Date('2026-11-30'));
  assert.equal(h.P.state.error, 'calendar_unavailable');
  assert.deepEqual(h.notices, ['calendar_unavailable']);
});

function rendering(t) {
  const h=setup(t,{escapeHtml: value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),cdn:{selfhst:path=>`https://icons.test/${path}`},t:key=>key,pluginConfig:{ShokoUrl:'http://internal-shoko/',ShokoUrlMappings:'http://jellyfin.test | https://public.test/shoko/'}});
  h.window.ApiClient.getImageUrl=id=>`http://jellyfin.test/Items/${id}/Images/Primary`;
  h.load('arr/calendar/calendar-page-render-events.js');return h;
}
test('calendar date ranges include leap day, week boundary, and thirty agenda days',t=>{
  const h=rendering(t);const d=new Date(2024,1,29,12);
  const month=h.P.getRangeForView(d,'month');assert.equal(month.start.getDate(),1);assert.equal(month.end.getDate(),29);assert.equal(month.end.getHours(),23);
  const week=h.P.getRangeForView(new Date(2024,2,3),'week');assert.equal(week.start.getDate(),26);assert.equal(week.start.getMonth(),1);assert.equal(week.end.getDate(),3);
  const agenda=h.P.getRangeForView(d,'agenda');assert.equal(agenda.end.getMonth(),2);assert.equal(agenda.end.getDate(),29);
  const day=h.P.getRangeForView(d,'day');assert.equal(day.start.getHours(),0);assert.equal(day.end.getMilliseconds(),999);
});
test('calendar Shoko cards escape metadata, map public URLs, and use Jellyfin posters',t=>{
  const h=rendering(t);const event={id:'x" onclick="bad',title:'<img src=x onerror=bad>',subtitle:'<script>bad</script>',source:'Shoko',instanceName:'<b>anime</b>',alsoInInstances:['Other'],type:'Series',releaseType:'Anime',releaseDate:'2026-02-01',shokoSeriesId:42,itemId:'safe-id'};
  h.document.body.innerHTML=h.P.renderCardItems([event]);
  assert.equal(h.document.querySelector('script'),null);assert.equal(h.document.querySelector('[onerror]'),null);
  assert.equal(h.document.querySelector('.je-calendar-card').getAttribute('data-event-id'),event.id);
  assert.equal(h.document.querySelector('.je-calendar-card-title-text').textContent,event.title);
  assert.equal(h.document.querySelector('.je-calendar-shoko-link').href,'https://public.test/shoko/webui/collection/series/42');
  assert.match(h.document.body.innerHTML,/Items\/safe-id\/Images\/Primary/);
  assert.equal(h.document.querySelector('.je-arr-badge').textContent,'<b>anime</b>, Other');
});
test('calendar Shoko links use the mapped address, else the configured one, and only http(s) addresses',t=>{
  const h=rendering(t);const event={id:'1',title:'Show',source:'Shoko',type:'Series',releaseType:'Anime',releaseDate:'2026-02-01',shokoSeriesId:42};
  const link=(url,mappings='')=>{
    Object.assign(h.JE.pluginConfig,{ShokoUrl:url,ShokoUrlMappings:mappings});
    h.document.body.innerHTML=h.P.renderCardItems([event]);
    return h.document.querySelector('.je-calendar-shoko-link')?.getAttribute('href')??null;
  };
  const path='/webui/collection/series/42';
  assert.equal(link('http://shoko.lan:8111/'),'http://shoko.lan:8111'+path);
  assert.equal(link('http://shoko.lan:8111/','http://other|https://other.example'),'http://shoko.lan:8111'+path);
  assert.equal(link('http://shoko.lan:8111/','http://jellyfin.test|https://a.example|https://b.example'),'http://shoko.lan:8111'+path);
  assert.equal(link('http://shoko.lan:8111','HTTP://Jellyfin.test/|https://public.example/shoko/'),'https://public.example/shoko'+path);
  assert.equal(link(''),null);
  for(const bad of ['javascript:alert(1)//','JavaScript:alert(1)//','java\nscript:alert(1)//',' data:text/html,x','vbscript:x','ftp://shoko.lan']) {
    assert.equal(link(bad),null,JSON.stringify(bad));
    if(!bad.includes('\n'))assert.equal(link('http://shoko.lan:8111','http://jellyfin.test|'+bad),null,'mapped to '+bad);
  }
  assert.ok(h.document.querySelector('.je-calendar-card img[alt="Series"]'),'the type icon stays without its link');
});

const eventOf=extra=>({id:'e',title:'Film',type:'Movie',releaseType:'DigitalRelease',releaseDate:'2026-02-01',source:'Radarr',...extra});
/** The backdrop style of an event's row, as the browser reads it from the attribute. */
function backdropOf(h,imageUrl){
  h.P.state.settings.displayMode='backdrop';
  h.document.body.innerHTML=h.P.renderEvent(eventOf({backdropUrl:imageUrl}));
  return h.document.querySelector('.je-calendar-event').getAttribute('style');
}
test('a calendar image address cannot leave its url(), and one that is encoded already is not encoded twice',t=>{
  const h=rendering(t);
  for(const quote of ["'",'&#39;']){
    const hostile=`https://x.test/a${quote});position:fixed;inset:0;background:url(${quote}https://evil.test/b`;
    const style=backdropOf(h,hostile);
    assert.equal(style.match(/'/g).length,2,`${quote}: only the url()'s own quotes: ${style}`);
    h.document.body.innerHTML=h.P.renderCardItems([eventOf({posterUrl:hostile})]);
    assert.equal(h.document.querySelectorAll('.je-calendar-card-image').length,1);
  }
  assert.match(backdropOf(h,'https://x.test/foo%20bar.jpg?a=1&b=2'),/url\('https:\/\/x\.test\/foo%20bar\.jpg\?a=1&b=2'\)/);
  h.document.body.innerHTML=h.P.renderCardItems([eventOf({posterUrl:'https://x.test/foo%20bar.jpg?a=1&b=2'})]);
  assert.equal(h.document.querySelector('.je-calendar-card-image').getAttribute('src'),'https://x.test/foo%20bar.jpg?a=1&b=2');
  assert.doesNotMatch(backdropOf(h,'javascript:alert(1)'),/url\(/,'not an image address: the plain colour');
});
test('an event without a picture has no image and keeps the plain colour',t=>{
  const h=rendering(t);
  h.document.body.innerHTML=h.P.renderCardItems([eventOf({posterUrl:''})]);
  assert.equal(h.document.querySelector('.je-calendar-card-image'),null);
  assert.doesNotMatch(backdropOf(h,''),/url\(/);
});
test('the Shoko icon links only to a web address',t=>{
  const h=rendering(t);const event=eventOf({type:'Series',releaseType:'Anime',source:'Shoko',shokoSeriesId:42});
  for(const [target,href] of [['https://public.test/shoko','https://public.test/shoko/webui/collection/series/42'],['javascript:alert(1)//',null],['shoko.local:8111',null],['shoko.local',null]]){
    h.JE.pluginConfig.ShokoUrlMappings=`http://jellyfin.test | ${target}`;
    h.document.body.innerHTML=h.P.renderCardItems([event]);
    assert.equal(h.document.querySelector('.je-calendar-shoko-link')?.getAttribute('href')??null,href,target);
    assert.ok(h.document.querySelector('.je-calendar-card img'),'the icon itself stays');
  }
});

function actions(t){
  const h=rendering(t);const saved=[];h.JE.saveUserSettings=(file,settings)=>saved.push({file,settings:{...settings}});
  h.P.renderPage=()=>{};h.P.syncPageModeClasses=()=>{};h.P.updateDisplayModeButtons=()=>{};h.P.toggleSidebarCollapsed=()=>{};
  h.load('arr/calendar/calendar-page-actions.js');return {...h,saved};
}
test('calendar view and display controls persist user preferences without redundant saves',async t=>{
  const h=actions(t);h.P.setDisplayMode('grid');h.P.setDisplayMode('grid');assert.equal(h.saved.length,1);assert.equal(h.saved[0].settings.calendarDisplayMode,'grid');
  h.P.setViewMode('week');h.P.setViewMode('week');await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.saved.length,2);assert.equal(h.saved[1].settings.calendarDefaultViewMode,'week');assert.equal(h.P.state.isLoading,false);
  h.P.toggleShowUnmonitored();assert.equal(h.window.localStorage.getItem('je.calendar.showUnmonitored:user-0'),'true');
});
test('calendar month navigation clamps anchor before shifting from month end',async t=>{
  const h=actions(t);h.P.state.viewMode='month';h.P.state.currentDate=new Date(2024,0,31);
  h.P.shiftPeriod('next');await new Promise(resolve=>setImmediate(resolve));assert.equal(h.P.state.currentDate.getMonth(),1);assert.equal(h.P.state.currentDate.getDate(),1);
  h.P.shiftPeriod('previous');await new Promise(resolve=>setImmediate(resolve));assert.equal(h.P.state.currentDate.getMonth(),0);
});
test('calendar card navigates to series while play button targets episode and unavailable movie stays put',t=>{
  const h=actions(t);h.P.state.events=[{id:'episode',type:'Series',hasFile:true,itemId:'series-id',itemEpisodeId:'episode-id'},{id:'movie',type:'Movie',hasFile:false,itemId:'movie-id'}];
  h.document.body.innerHTML='<div class="je-calendar-card" data-event-id="episode"><button class="je-calendar-play-btn" data-event-id="episode"></button></div><div class="je-calendar-card" data-event-id="movie"></div>';
  h.document.body.addEventListener('click',h.P.handleEventClick);
  h.document.querySelector('.je-calendar-card').click();assert.equal(h.window.location.hash,'#/details?id=series-id');
  h.document.querySelector('button').click();assert.equal(h.window.location.hash,'#/details?id=episode-id');
  h.document.querySelector('[data-event-id="movie"]').click();assert.equal(h.window.location.hash,'#/details?id=episode-id');
  // Through Jellyfin's router: an address that changes by itself is Back to it, and Back shows the page as it was left.
  const shown=[];h.window.Emby={Page:{show:path=>shown.push(path)}};h.document.querySelector('.je-calendar-card').click();
  assert.deepEqual([shown,h.window.location.hash],[['#/details?id=series-id'],'#/details?id=episode-id']);
});
test('a title opened from the calendar once more is loaded anew, also when Jellyfin’s router still stands at it',t=>{
  const h=actions(t);h.P.state.events=[{id:'movie',type:'Movie',hasFile:true,itemId:'movie-id'}];
  h.document.body.innerHTML='<div class="je-calendar-card" data-event-id="movie"></div>';
  h.document.body.addEventListener('click',h.P.handleEventClick);
  // Firefox: the calendar kept the step back to its own address from the router, which is still at the film and would load nothing.
  const shown=[];h.window.Emby={Page:{show:path=>shown.push(path),lastPath:'/details?id=movie-id'}};
  h.document.querySelector('.je-calendar-card').click();
  assert.deepEqual([shown,h.window.location.hash],[[],'#!/details?id=movie-id'],'Jellyfin sends this address on and loads the page');
  h.window.Emby.Page.lastPath='/details?id=other';h.document.querySelector('.je-calendar-card').click();
  assert.deepEqual(shown,['#/details?id=movie-id']);
});
