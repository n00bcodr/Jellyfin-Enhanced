import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { createHarness, deferred } from '../../helpers/harness.mjs';
const card='<div class="card" data-id="AA-BB" data-type="Movie"><div class="cardScalable"><div class="cardImageContainer"></div><div class="cardOverlayContainer"></div></div></div>';
function setup(t,html=card){const idle=[],timers=new Map(),changes=new Map(),calls=[],rendered=[];let seq=0;const response=deferred();
 const h=createHarness({html,globals:{requestIdleCallback:fn=>idle.push(fn),setTimeout:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq;},clearTimeout:id=>timers.delete(id)},apiClient:{ajax:options=>{calls.push(options);return response.promise;}},JE:{pluginConfig:{TagCacheServerMode:false},currentSettings:{},core:{tagRenderer:{applyCornerStacking(){},scheduleCornerStacking(){}}},session:{onUserChange:(id,fn)=>changes.set(id,fn)}}});t.after(()=>h.close());h.load('tags/tag-pipeline.js');
 h.JE.tagPipeline.registerRenderer('probe',{isEnabled:()=>true,render:(host,item)=>{rendered.push({host,item});const chip=h.document.createElement('span');chip.className='probe-tag';host.append(chip);}});
 return Object.assign(h,{idle,timers,response,calls,rendered,changes,scan(){while(idle.length)idle.shift()({timeRemaining:()=>50});},fetch(){for(const[id,timer]of[...timers])if(timer.ms===50){timers.delete(id);timer.fn();}}});}
test('tag pipeline re-resolves a detached host before rendering a delayed response',async t=>{
 const h=setup(t);h.scan();h.fetch();assert.equal(h.calls.length,1);assert.deepEqual(JSON.parse(h.calls[0].data),['aabb']);
 const old=h.document.querySelector('.je-tag-host');old.remove();h.response.resolve({Items:[{Id:'aabb',Type:'Movie'}]});await settle();
 assert.equal(h.rendered.length,1);assert.notEqual(h.rendered[0].host,old);assert.equal(h.rendered[0].host.isConnected,true);assert.equal(h.document.querySelectorAll('.probe-tag').length,1);
 assert.equal(h.document.querySelector('.cardImageContainer .probe-tag'),null);
});
test('tag pipeline renders duplicate IDs to every card with one batch item lookup',async t=>{
 const h=setup(t,card+card);h.scan();h.fetch();assert.deepEqual(JSON.parse(h.calls[0].data),['aabb']);h.response.resolve({Items:[{Id:'aabb',Type:'Movie'}]});await settle();assert.equal(h.document.querySelectorAll('.probe-tag').length,2);
});
test('tag pipeline drops removed cards while a lookup is pending',async t=>{
 const h=setup(t);h.scan();h.fetch();h.document.querySelector('.card').remove();h.response.resolve({Items:[{Id:'aabb',Type:'Movie'}]});await settle();assert.equal(h.rendered.length,0);
});
test('tag pipeline rejects a late previous-user batch after identity reset',async t=>{
 const h=setup(t);h.scan();h.fetch();h.changes.get('tag-pipeline')({userId:'b'});h.response.resolve({Items:[{Id:'aabb',Type:'Movie',Genres:['private']} ]});await settle();assert.equal(h.rendered.length,0);
});
test('the Spoiler Guard tag strip revision comes from the bootstrap, then each current /tag-data answer, and resets with the user',async t=>{
 const idle=[],timers=new Map(),changes=new Map(),answers=[],extras=[];let seq=0;
 const h=createHarness({html:card,globals:{requestIdleCallback:fn=>idle.push(fn),setTimeout:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq;},clearTimeout:id=>timers.delete(id)},
  apiClient:{ajax:()=>{const answer=deferred();answers.push(answer);return answer.promise;}},
  JE:{pluginConfig:{TagCacheServerMode:false},currentSettings:{},takePrefetched:name=>name==='TagStripRevision'?'none':undefined,core:{tagRenderer:{applyCornerStacking(){},scheduleCornerStacking(){}}},session:{onUserChange:(id,fn)=>changes.set(id,fn)}}});
 t.after(()=>h.close());h.load('tags/tag-pipeline.js');
 h.JE.tagPipeline.registerRenderer('probe',{isEnabled:()=>true,render:(host,item,extra)=>extras.push(extra.stripRevision)});
 const scan=()=>{while(idle.length)idle.shift()({timeRemaining:()=>50});};
 const fetch=()=>{for(const[id,timer]of[...timers])if(timer.ms===50){timers.delete(id);timer.fn();}};
 assert.equal(h.JE.tagPipeline.tagStripRevision(),'none','the bootstrap value before any request');
 // A batch cancelled by a reinitialize: its answer is dropped, revision and all.
 scan();fetch();h.JE.tagPipeline.clearProcessed();h.JE.tagPipeline.scheduleScan();scan();
 answers[0].resolve({Items:[],StripRevision:'g1:old'});await settle();
 assert.equal(h.JE.tagPipeline.tagStripRevision(),'none');
 fetch();await settle();
 assert.equal(answers.length,2);
 answers[1].resolve({Items:[{Id:'aabb',Type:'Movie'}],StripRevision:'g1:new'});await settle();
 assert.equal(h.JE.tagPipeline.tagStripRevision(),'g1:new');
 assert.deepEqual(extras,['g1:new'],'each render learns its own answer\'s revision');
 changes.get('tag-pipeline')({userId:'b'});
 assert.equal(h.JE.tagPipeline.tagStripRevision(),null,'unknown for the next user until an answer says');
});
test('tag pipeline drains the cards queued while a cancelled batch was in flight',async t=>{
 // A reinitialize (clearProcessed) while a batch awaits its response bumps the
 // generation; the scan that follows re-queues the card but cannot start a drain
 // while the old one runs. The old drain must hand over when it exits.
 const h=setup(t);h.scan();h.fetch();assert.equal(h.calls.length,1);
 h.JE.tagPipeline.clearProcessed();h.JE.tagPipeline.scheduleScan();h.scan();
 assert.equal(h.calls.length,1,'no second fetch while the first drain is still running');
 h.response.resolve({Items:[{Id:'aabb',Type:'Movie'}]});await settle();
 assert.equal(h.rendered.length,0,'the cancelled generation renders nothing');
 h.fetch();await settle();
 assert.equal(h.calls.length,2,'the queued card is fetched by a new drain');
 assert.equal(h.rendered.length,1);
});
test('tag pipeline skips hidden/admin/nonmedia cards without transport',t=>{
 const h=setup(t,`<div id="pluginsPage">${card}</div>${card.replace('class="card"','class="card je-hidden"')}${card.replace('data-type="Movie"','data-type="Person"')}`);h.scan();h.fetch();assert.equal(h.calls.length,0);assert.equal(h.rendered.length,0);
});

test('individual fallback drops facts immediately when the user changed during /Items', async t => {
 const h=setup(t); const item=deferred();
 h.window.ApiClient.getItem=()=>item.promise;
 h.scan();h.fetch();h.response.reject(new Error('tag-data unavailable'));await settle();
 h.changes.get('tag-pipeline')({userId:'b'});
 item.resolve({Id:'aabb',Type:'Movie',Genres:['private']});await settle();
 assert.equal(h.rendered.length,0);
 let fetched=false;h.window.ApiClient.ajax=async()=>{fetched=true;return {Items:[]};};
 await h.JE.tagPipeline.itemLookFacts('aabb');
 assert.equal(fetched,true,'old facts were never remembered');
});

test('one item\'s look facts are asked for with the episode and collection-member dates, which the Status renderer draws and keeps', async t => {
 // Upstream 324b5c92: a collection's Just Added reads LatestEpisodeAdded, which /tag-data only resolves when asked.
 const h=setup(t);
 h.window.ApiClient.getUrl=(path,params)=>`http://jellyfin.test${path}${params?`?${new URLSearchParams(params)}`:''}`;
 const facts=h.JE.tagPipeline.itemLookFacts('aabb');
 assert.equal(h.calls.length,1);
 const url=new URL(h.calls[0].url);
 assert.match(url.pathname,/\/JellyfinEnhanced\/tag-data\//);
 assert.equal(url.searchParams.get('latestEpisode'),'true');
 h.response.resolve({Items:[{Id:'aabb',Type:'BoxSet',LatestEpisodeAdded:5}]});
 assert.equal((await facts).LatestEpisodeAdded,5);
});

for (const inFlight of [false, true]) test(`navigation retries cards whose work was cancelled (in-flight=${inFlight})`, async t => {
 const h=setup(t);let navigate;
 h.JE.currentSettings.qualityTagsEnabled=true;
 h.JE.helpers={onBodyMutation(){},onNavigate(fn){navigate=fn;}};
 h.JE.tagPipeline.initialize();await settle();h.scan();
 if(inFlight)h.fetch();
 h.window.location.hash='#/details?id=series';navigate();h.scan();
 if(inFlight){h.response.resolve({Items:[{Id:'aabb',Type:'Movie'}]});await settle();assert.equal(h.rendered.length,0,'old navigation cannot render');}
 h.fetch();
 assert.equal(h.calls.length,inFlight?2:1,'cancelled cards are fetched again');
 h.response.resolve({Items:[{Id:'aabb',Type:'Movie'}]});await settle();
 assert.equal(h.rendered.length,1);
});

test('cache-off navigation cancels the old debounce and requeues every pending season card', async t => {
 const ids=['11111111111111111111111111111111','22222222222222222222222222222222'];
 const seasons=ids.map(id=>card.replace('AA-BB',id).replace('Movie','Season')).join('');
 const h=setup(t,seasons);let navigate;
 h.JE.currentSettings.qualityTagsEnabled=true;
 h.JE.helpers={onBodyMutation(){},onNavigate(fn){navigate=fn;}};
 h.JE.tagPipeline.initialize();await settle();h.scan();
 assert.ok([...h.timers.values()].some(timer=>timer.ms===50),'seasons queued before navigation');
 const detached=h.document.querySelector('.card');detached.remove();
 h.window.location.hash='#/details?id=series';navigate();
 assert.equal([...h.timers.values()].filter(timer=>timer.ms===50).length,0,'the cancelled queue owns no fetch timer');
 h.document.body.append(detached);h.JE.tagPipeline.scheduleScan();h.scan();h.fetch();
 assert.equal(h.calls.length,1);
 assert.deepEqual(JSON.parse(h.calls[0].data).sort(),ids,'both surviving and reattached seasons are retried');
 h.response.resolve({Items:ids.map(Id=>({Id,Type:'Season'}))});await settle();
 assert.equal(h.document.querySelectorAll('.probe-tag').length,2,'both seasons render without reload');
 h.window.location.hash='#/details?id=another-series';navigate();h.scan();h.fetch();
 assert.equal(h.calls.length,1,'completed cards keep their processed markers');
});

for (const attribute of ['data-id', 'data-itemid']) for (const artworkReady of [false, true]) {
 test(`episode identity uses ${attribute} before and after borrowed artwork loads (ready=${artworkReady})`, async t => {
  const episode='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',season='bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const html=card.replace('data-id="AA-BB"',`${attribute}="AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA"`).replace('Movie','Episode');
  const h=setup(t,html),image=h.document.querySelector('.cardImageContainer');
  const loadArtwork=()=>{image.style.backgroundImage=`url("/Items/${season}/Images/Primary")`;};
  if(artworkReady)loadArtwork();
  h.scan();
  if(!artworkReady)loadArtwork();
  h.fetch();
  assert.deepEqual(JSON.parse(h.calls[0].data),[episode],'the episode, never its season artwork, supplies tag data');
  h.response.resolve({Items:[{Id:episode,Type:'Episode',CommunityRating:9.1},{Id:season,Type:'Season',CommunityRating:4.2}]});await settle();
  assert.equal(h.rendered.length,1);
  assert.equal(h.rendered[0].item.Id,episode);
  assert.equal(h.rendered[0].item.CommunityRating,9.1);
 });
}

test('valid card identity wins for other media types while artwork remains a fallback', async t => {
 const item='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',poster='bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
 const withImage=card.replace('AA-BB',item).replace('class="cardImageContainer"',`class="cardImageContainer" style='background-image:url("/Items/${poster.toUpperCase()}/Images/Primary")'`);
 const h=setup(t,withImage+withImage.replace(`data-id="${item}"`,'')+withImage.replace(item,'not-an-item'));
 h.scan();h.fetch();
 assert.deepEqual(JSON.parse(h.calls[0].data).sort(),[item,poster]);
 h.response.resolve({Items:[{Id:item,Type:'Movie'},{Id:poster,Type:'Movie'}]});await settle();
 assert.equal(h.rendered.length,3,'missing or invalid attributes retain the poster URL fallback');
});

test('with no server tag data to wait for, cards that draw nothing are gone through as fast as they go', async t => {
 // The server cache is off and the local caches are cold: every card is a miss, queued for the batch fetch, which
 // starts once the whole page has been scanned. Those slices cost next to nothing and are sized for it.
 const ids=Array.from({length:120},(_,i)=>i.toString(16).padStart(32,'0'));
 // The clock is fixed: slices are sized from the time a card measured, so on a slow runner the same slices
 // cost real milliseconds and the scan took more of them than this asserts. Zero cost is the case under test.
 const idle=[],timers=[],calls=[];
 const h=createHarness({html:ids.map(id=>card.replace('AA-BB',id)).join(''),
  globals:{requestIdleCallback:fn=>{idle.push(fn);return idle.length;},setTimeout:(fn,ms)=>{timers.push({fn,ms});return timers.length;},clearTimeout(){}},
  apiClient:{ajax:async options=>{calls.push(options);return {Items:[]};}},
  JE:{pluginConfig:{TagCacheServerMode:false},currentSettings:{qualityTagsEnabled:true},helpers:{onBodyMutation(){},onNavigate(){}},core:{tagRenderer:{applyCornerStacking(){},scheduleCornerStacking(){}}}}});
 t.after(()=>h.close());
 Object.defineProperty(h.window,'performance',{configurable:true,value:{now:()=>0}});
 h.load('tags/tag-pipeline.js');
 h.JE.tagPipeline.registerRenderer('probe',{isEnabled:()=>true,render(){},renderFromCache:()=>false});
 h.JE.tagPipeline.scheduleScan();
 let slices=0;
 for(;slices<60&&idle.length;slices++){idle.shift()({timeRemaining:()=>50,didTimeout:false});await settle();}
 assert.ok(slices<=8,`the scan of 120 cards took ${slices} idle periods (24 at five cards each)`);
 assert.ok(timers.some(timer=>timer.ms===50),'and the batch fetch is on its way');
});

/** Track the private fact maps without exposing production-only diagnostics. */
function factsHarness(t) {
  const maps = [];
  class TrackedMap extends Map {
    constructor(...args) { super(...args); maps.push(this); }
  }
  const h = createHarness({ globals: { Map: TrackedMap, requestIdleCallback() {} } });
  t.after(() => h.close());
  h.load('tags/tag-pipeline.js');
  let now = 1000000;
  h.window.Date.now = () => now;
  const pipeline = h.JE.tagPipeline;
  pipeline.rememberItemFacts({ Id: 'seed', Type: 'Season', SeriesId: 'series', IndexNumber: 1 });
  const seasons = maps.find(map => map.get('series:1') === 'seed');
  const items = maps.find(map => map.get('seed')?.entry?.Id === 'seed');
  return { pipeline, items, seasons, advance() { now += 11 * 60 * 1000; } };
}

test('20,000 expired season facts also evict their season lookups', t => {
  const h = factsHarness(t);
  for (let i = 0; i < 20000; i++) {
    h.pipeline.rememberItemFacts({ Id: `season${i}`, Type: 'Season', SeriesId: 'series', IndexNumber: i + 2 });
    h.advance();
    assert.equal(h.pipeline.peekItemFacts(`season${i}`), null);
  }
  assert.equal(h.pipeline.peekItemFacts('seed'), null);
  assert.equal(h.items.size, 0);
  assert.equal(h.seasons.size, 0, 'expired items leave no orphan season keys');
});

test('replacing season identities and reusing a season key keep both maps consistent', t => {
  const h = factsHarness(t);
  for (let i = 0; i < 20000; i++) {
    h.pipeline.rememberItemFacts({ Id: 'seed', Type: 'Season', SeriesId: 'series', IndexNumber: i + 2 });
  }
  assert.equal(h.items.size, 1);
  assert.equal(h.seasons.size, 1, 'a changed series/season removes its previous key');
  assert.equal(h.pipeline.peekSeasonFacts('series', 1), null);
  h.pipeline.rememberItemFacts({ Id: 'replacement', Type: 'Season', SeriesId: 'series', IndexNumber: 20001 });
  assert.equal(h.pipeline.peekSeasonFacts('series', 20001).Id, 'replacement');
  for (const [key, id] of h.seasons) assert.equal(h.items.get(id)?.seasonKey, key);
  h.pipeline.rememberItemFacts({ Id: 'replacement', Type: 'Series' });
  assert.equal(h.seasons.size, 0, 'replacing a season with another type removes its lookup');
});

test('container facts evict the oldest entries and their lookups at the memory cap', t => {
  const h = factsHarness(t);
  for (let i = 0; i < 5000; i++) {
    h.pipeline.rememberItemFacts({ Id: `season${i}`, Type: 'Season', SeriesId: 'series', IndexNumber: i + 2 });
  }
  assert.equal(h.items.size, 5000);
  assert.equal(h.seasons.size, 5000);
  assert.equal(h.pipeline.peekItemFacts('seed'), null, 'oldest fact evicted first');
  assert.equal(h.pipeline.peekSeasonFacts('series', 1), null);
  assert.equal(h.pipeline.peekSeasonFacts('series', 2).Id, 'season0', 'newer facts survive the cap');
  for (const [key, id] of h.seasons) assert.equal(h.items.get(id)?.seasonKey, key);
});

test('guard invalidation releases a drain waiting for an old first episode and rejects that episode when it eventually arrives', async t => {
 const idle=[],timers=new Map(),seen=[],oldEpisode=deferred();let seq=0,guarded=false,requests=0;
 const html=card+card.replace('AA-BB','CC-DD').replace('data-type="Movie"','data-type="Series"');
 const h=createHarness({html,globals:{requestIdleCallback:fn=>idle.push(fn),setTimeout:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq;},clearTimeout:id=>timers.delete(id)},
  apiClient:{ajax:async options=>{
   const ids=JSON.parse(options.data);if(ids.length===1&&ids[0]==='eeff')return oldEpisode.promise;
   requests++;return {StripRevision:guarded?'g2:guarded':'none',Items:[{Id:'aabb',Type:'Movie'},{Id:'ccdd',Type:'Series',FirstEpisode:guarded?null:{Id:'eeff',NeedsStreamFetch:true}}]};
  }},JE:{pluginConfig:{TagCacheServerMode:false},currentSettings:{},helpers:{onBodyMutation(){},onNavigate(){},addCSS(){}},core:{tagRenderer:{applyCornerStacking(){},scheduleCornerStacking(){}}}}});
 t.after(()=>h.close());h.load('tags/tag-pipeline.js');
 h.JE.tagPipeline.registerRenderer('probe',{isEnabled:()=>true,needsFirstEpisode:true,render:(el,item,extras)=>seen.push([item.Id,extras.stripRevision])});h.JE.tagPipeline.initialize();
 const flush=async()=>{for(let n=0;n<5;n++){while(idle.length)idle.shift()({timeRemaining:()=>50});for(const[id,timer]of[...timers])if(timer.ms===50){timers.delete(id);timer.fn();}await settle();}};
 await flush();assert.equal(requests,1);assert.deepEqual(seen,[['aabb','none']]);
 guarded=true;await h.JE.tagPipeline.invalidateServerCache();await flush();
 assert.equal(requests,2,'new policy is fetched while the obsolete episode remains unresolved');
 assert.deepEqual(seen,[['aabb','none'],['aabb','g2:guarded'],['ccdd','g2:guarded']]);
 oldEpisode.resolve({Items:[{Id:'eeff',Type:'Episode',Genres:['obsolete']}],StripRevision:'none'});await flush();
 assert.equal(seen.length,3,'obsolete first-episode completion cannot render or stamp anything');
 assert.equal(h.JE.tagPipeline.tagStripRevision(),'g2:guarded');
});

/** A page whose requests are answered one by one, `calls[n]` being the ids and the answer of the n-th. `wait` lets the time pass that a batch is waited for. */
function oneByOne(t){
 const calls=[],idle=[],timers=new Map(),drawn=[];let seq=0,navigated;
 const h=createHarness({html:'',globals:{requestIdleCallback:fn=>idle.push(fn),setTimeout:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq;},clearTimeout:id=>timers.delete(id)},
  apiClient:{ajax:options=>{const answer=deferred();calls.push({ids:JSON.parse(options.data),...answer});return answer.promise;}},
  JE:{pluginConfig:{TagCacheServerMode:false},currentSettings:{},helpers:{onBodyMutation(){},onNavigate(fn){navigated=fn;},addCSS(){}},core:{tagRenderer:{applyCornerStacking(){},scheduleCornerStacking(){}}}}});
 t.after(()=>h.close());h.load('tags/tag-pipeline.js');
 h.JE.tagPipeline.registerRenderer('probe',{isEnabled:()=>true,render:(host,item)=>drawn.push(item.Id)});h.JE.tagPipeline.initialize();
 const run=async longest=>{for(let n=0;n<4;n++){while(idle.length)idle.shift()({timeRemaining:()=>50});for(const[id,timer]of[...timers])if(timer.ms<=longest){timers.delete(id);timer.fn();}await settle();}};
 return Object.assign(h,{calls,drawn,rest:()=>run(50),wait:()=>run(20_000),
  /** The timers of just this length are over. */
  async pause(length){for(const[id,timer]of[...timers])if(timer.ms===length){timers.delete(id);timer.fn();}await run(50);},
  async open(page){h.document.body.innerHTML='';h.window.location.hash=page;navigated();await run(50);},
  async fail(n){calls[n].reject({status:503});await run(50);},
  async show(id){h.document.body.insertAdjacentHTML('beforeend',card.replace('AA-BB',id));h.JE.tagPipeline.scheduleScan();await run(50);},
  async answer(n){calls[n].resolve({StripRevision:'none',Items:calls[n].ids.map(Id=>({Id,Type:'Movie'}))});await run(50);}});
}
test('a request for tag data that is never answered holds the cards after it up for twenty seconds only, and is drawn if it is answered after all',async t=>{
 const h=oneByOne(t);await h.show('aa');await h.show('bb');
 assert.deepEqual(h.calls.map(({ids})=>ids),[['aa']],'one at a time');
 await h.wait();
 assert.deepEqual(h.calls.map(({ids})=>ids).slice(1),[['bb']]);
 await h.answer(1);await h.answer(0);
 assert.deepEqual(h.drawn,['bb','aa']);
 await h.show('cc');await h.answer(2);
 assert.deepEqual([h.calls.length,h.drawn],[3,['bb','aa','cc']],'drawn ones are not asked for again');
});
test('cards whose tag data never came are asked for again when the page is looked through',async t=>{
 const h=oneByOne(t);await h.show('aa');await h.wait();
 await h.show('bb');
 assert.deepEqual(h.calls.map(({ids})=>ids),[['aa'],['aa','bb']]);
 await h.answer(1);
 assert.deepEqual(h.drawn,['aa','bb']);
});
test('a server that answers nothing has two requests for tag data at most',async t=>{
 const h=oneByOne(t);for(const id of ['aa','bb'])await h.show(id);
 await h.wait();await h.show('cc');await h.wait();await h.wait();
 assert.equal(h.calls.length,2);
 await h.answer(0);await h.wait();
 assert.deepEqual(h.calls.slice(2).map(({ids})=>ids),[['aa','cc']],'the first one was looked at again meanwhile');
});
test('a request that is never answered on one page does not hold up the next page for longer than its own',async t=>{
 const h=oneByOne(t);await h.show('aa');await h.wait();
 await h.open('#/movies');
 await h.show('bb');await h.show('cc');await h.wait();
 assert.deepEqual(h.calls.map(({ids})=>ids),[['aa'],['bb'],['cc']]);
});
test('tag data that could not be had is asked for again after a pause that grows, without anybody scrolling',async t=>{
 const h=oneByOne(t),asked=()=>h.calls.map(({ids})=>ids.join());
 await h.show('aa');await h.fail(0);await h.show('bb');await h.fail(1);
 assert.deepEqual(asked(),['aa','bb'],'not at every look');
 await h.pause(30_000);
 assert.deepEqual(asked().slice(2),['aa,bb']);
 await h.fail(2);await h.pause(30_000);
 assert.equal(h.calls.length,3,'the server is still gone: a longer pause');
 await h.pause(60_000);await h.answer(3);
 assert.deepEqual([asked().slice(3),h.drawn],[['aa,bb'],['aa','bb']]);
 await h.show('cc');await h.fail(4);await h.pause(30_000);
 assert.deepEqual(asked().slice(4),['cc','cc'],'it had answered: the first pause again');
});
