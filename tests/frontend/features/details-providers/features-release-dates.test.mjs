import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,deferred,jsonResponse} from '../../helpers/harness.mjs';
/** core.api.fetch over the window's own fetch: decoded, or a rejection with the status. */
async function coreFetch(window,url){const response=await window.fetch(url);if(!response.ok)throw Object.assign(new Error(`HTTP ${response.status}`),{status:response.status});return response.json();}
function setup(t,{item={Type:'Movie',ProviderIds:{Tmdb:'42'}},data={},fetch,getItem,JE={}}={}){
 let itemCalls=0,fetchCalls=0;const h=createHarness({html:'<div id="info"></div>',apiClient:{getItem:async(...args)=>{itemCalls++;return getItem?getItem(...args):item;}},fetch:async(...args)=>{fetchCalls++;return fetch?fetch(...args):jsonResponse(data);},JE:{pluginConfig:{DEFAULT_REGION:'AU'},t:key=>key,helpers:{addCSS:()=>{}},core:{api:{fetch:url=>coreFetch(h.window,url)}},...JE}});
 t.after(()=>h.close());h.load('enhanced/itemdetails/features-release-dates.js');return {...h,api:h.JE.internals.features,container:h.document.getElementById('info'),counts:()=>({itemCalls,fetchCalls}),async settle(){await new Promise(done=>setImmediate(done));}};
}
test('release chips deduplicate in-flight requests and resolve regional theatrical/digital/physical dates',async t=>{
 const pending=deferred();const h=setup(t,{fetch:()=>pending.promise});h.api.displayReleaseDate('movie',h.container);h.api.displayReleaseDate('movie',h.container);
 pending.resolve(jsonResponse({results:[{iso_3166_1:'AU',release_dates:[{type:3,release_date:'2025-03-01'},{type:2,release_date:'2025-02-01'}]},{iso_3166_1:'US',release_dates:[{type:4,release_date:'2025-04-01'}]},{iso_3166_1:'GB',release_dates:[{type:5,release_date:'2025-05-01'}]}]}));await h.settle();
 assert.equal(h.container.querySelectorAll('.mediaInfoItem-releaseDate').length,3);assert.match(h.container.querySelector('.je-release-date-cinema').textContent,/Feb/);assert.deepEqual(h.counts(),{itemCalls:1,fetchCalls:1});
 h.container.replaceChildren();h.api.displayReleaseDate('movie',h.container);assert.equal(h.container.children.length,3);assert.deepEqual(h.counts(),{itemCalls:1,fetchCalls:1});
});
test('a release type listed in several countries prefers the configured region, then US, over list order',async t=>{
 // GB is listed first and has the earliest date, US the next earliest; the configured AU still wins.
 const dates={GB:'2025-01-05',US:'2025-02-05',AU:'2025-03-05'};
 const data=countries=>({results:countries.map(iso=>({iso_3166_1:iso,release_dates:[{type:4,release_date:dates[iso]}]}))});
 const configured=setup(t,{data:data(['GB','US','AU'])});configured.api.displayReleaseDate('movie',configured.container);await configured.settle();
 assert.match(configured.container.querySelector('.je-release-date-digital').textContent,/Mar/);
 const fallback=setup(t,{data:data(['GB','US'])});fallback.api.displayReleaseDate('movie',fallback.container);await fallback.settle();
 assert.match(fallback.container.querySelector('.je-release-date-digital').textContent,/Feb/);
});
test('movie dates follow the user country: Seerr region when followed, else their pick, else the admin default',async t=>{
 const data={results:['AU','IE','FR'].map((iso,i)=>({iso_3166_1:iso,release_dates:[{type:4,release_date:`2025-0${i+1}-05`}]}))};
 const seerr=region=>({jellyseerrAPI:{getStreamingRegion:async()=>region}});
 const follow={DEFAULT_REGION:'AU',ElsewhereUseSeerrRegion:true,JellyseerrEnabled:true};
 for(const [JE,month] of [
  [{userConfig:{elsewhere:{Region:'ie'}}},/Feb/],
  [{userConfig:{elsewhere:{Region:''}}},/Jan/],
  [{userConfig:{elsewhere:{Region:'IE'}},...seerr('FR')},/Feb/],
  [{userConfig:{elsewhere:{Region:'IE'}},pluginConfig:follow,...seerr('FR')},/Mar/],
  [{userConfig:{elsewhere:{Region:'IE'}},pluginConfig:follow,...seerr(null)},/Feb/],
 ]){
  const h=setup(t,{data,JE});h.api.displayReleaseDate('movie',h.container);await h.settle();
  assert.match(h.container.querySelector('.je-release-date-digital').textContent,month);
 }
});
test('changing country drops the cached release dates',async t=>{
 const data={results:[{iso_3166_1:'AU',release_dates:[{type:4,release_date:'2025-01-05'}]},{iso_3166_1:'IE',release_dates:[{type:4,release_date:'2025-02-05'}]}]};
 const h=setup(t,{data,JE:{userConfig:{elsewhere:{Region:'AU'}}}});
 h.api.displayReleaseDate('movie',h.container);await h.settle();assert.match(h.container.textContent,/Jan/);
 h.JE.userConfig.elsewhere={Region:'IE'};h.window.dispatchEvent(new h.window.CustomEvent('je:elsewhere-region-changed'));
 assert.equal(h.container.children.length,0);h.api.displayReleaseDate('movie',h.container);await h.settle();
 assert.match(h.container.textContent,/Feb/);assert.equal(h.counts().fetchCalls,2);
});
test('a guarded episode that was just marked watched shows its date: what was kept of it is dropped, and no other chip goes',async t=>{
 const listeners=[];const lifecycle={register:()=>({addListener:(target,type,fn)=>{listeners.push(type);target.addEventListener(type,fn);}})};
 let item={Type:'Episode',SeriesId:'series',ProviderIds:{}};
 const g=setup(t,{getItem:async(_user,id)=>id==='series'?{Type:'Series',ProviderIds:{Tmdb:'42'}}:item,JE:{spoilerBlur:{hasAnyState:()=>true},core:{lifecycle,api:{fetch:url=>coreFetch(g.window,url)}}}});
 g.api.displayReleaseDate('episode',g.container);await g.settle();assert.equal(shownIn(g.container),0,'hidden by the guard');
 item={...item,PremiereDate:'2025-02-03T00:00:00Z'};
 g.window.dispatchEvent(new g.window.CustomEvent('je:spoiler-watched-changed'));
 g.container.replaceChildren();g.api.displayReleaseDate('episode',g.container);await g.settle();
 assert.equal(shownIn(g.container),1);assert.deepEqual(listeners,['je:spoiler-watched-changed']);
 g.window.dispatchEvent(new g.window.CustomEvent('je:spoiler-watched-changed'));assert.equal(shownIn(g.container),1,'a page that is not drawn again keeps its chip');
 // Marked while the date is still looked up: that answer is from before, and is not kept.
 const before=deferred();let slow=before.promise;const getItem=g.window.ApiClient.getItem;
 g.window.ApiClient.getItem=async(user,id)=>id==='second'?slow:getItem(user,id);
 g.container.replaceChildren();g.api.displayReleaseDate('second',g.container);await g.settle();
 g.window.dispatchEvent(new g.window.CustomEvent('je:spoiler-watched-changed'));
 before.resolve({Type:'Episode',SeriesId:'series',ProviderIds:{}});await g.settle();slow=item;
 g.container.replaceChildren();g.api.displayReleaseDate('second',g.container);await g.settle();
 assert.equal(shownIn(g.container),1);
});
test('episode premiere date bypasses external TMDB request',async t=>{
 const h=setup(t,{getItem:async(_user,id)=>id==='series'?{Type:'Series',ProviderIds:{Tmdb:'42'}}:{Type:'Episode',SeriesId:'series',PremiereDate:'2025-02-03T00:00:00Z'}});h.api.displayReleaseDate('episode',h.container);await h.settle();assert.equal(h.container.children.length,1);assert.equal(h.counts().fetchCalls,0);
});
test('missing metadata produces no placeholder or external request',async t=>{
 const h=setup(t,{item:{Type:'Movie'}});h.api.displayReleaseDate('movie',h.container);await h.settle();assert.equal(h.container.children.length,0);assert.equal(h.counts().fetchCalls,0);
});
/** What the info row shows; after a failed lookup its hidden placeholder stays, so the page does not ask again. */
const shownIn=container=>[...container.children].filter(chip=>chip.style.display!=='none'&&chip.style.visibility!=='hidden').length;
test('release-date network failure shows nothing and logs expected diagnostic',async t=>{
 const h=setup(t,{fetch:async()=>jsonResponse({},503)});h.expectConsoleError(/TMDB request failed/);h.api.displayReleaseDate('movie',h.container);await h.settle();assert.equal(shownIn(h.container),0);
 h.api.displayReleaseDate('movie',h.container);await h.settle();assert.equal(h.counts().fetchCalls,1);
});
test('release response arriving after navigation does not recreate removed chips',async t=>{
 const response=deferred();const h=setup(t,{fetch:()=>response.promise});h.api.displayReleaseDate('movie',h.container);await Promise.resolve();
 const placeholder=h.container.querySelector('.mediaInfoItem-releaseDate');assert.ok(placeholder);h.container.replaceChildren();
 response.resolve(jsonResponse({results:[{iso_3166_1:'US',release_dates:[{type:3,release_date:'2025-01-01'}]}]}));await h.settle();
 assert.equal(h.container.children.length,0);assert.equal(placeholder.childElementCount,0);assert.equal(placeholder.textContent.trim(),'');
});
test('calendar dates show the same day west of UTC',async t=>{
 // Runners pin TZ=UTC; switch this process to a zone behind UTC for the duration of the test.
 const previous=process.env.TZ;process.env.TZ='America/Los_Angeles';
 t.after(()=>{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;});
 assert.ok(new Date(2025,1,1).getTimezoneOffset()>0);
 const h=setup(t,{data:{results:[{iso_3166_1:'AU',release_dates:[{type:3,release_date:'2025-02-01T00:00:00.000Z'},{type:4,release_date:'2025-03-01'}]}]}});
 h.api.displayReleaseDate('movie',h.container);await h.settle();
 const format=(year,month,day)=>new Date(year,month-1,day).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'});
 assert.equal(h.container.querySelector('.je-release-date-cinema').textContent.slice('local_movies'.length),format(2025,2,1));
 assert.equal(h.container.querySelector('.je-release-date-digital').textContent.slice('ondemand_video'.length),format(2025,3,1));
 const episode=setup(t,{getItem:async(_user,id)=>id==='series'?{Type:'Series',ProviderIds:{Tmdb:'42'}}:{Type:'Episode',SeriesId:'series',PremiereDate:'2025-02-03T00:00:00.0000000Z'}});
 episode.api.displayReleaseDate('episode',episode.container);await episode.settle();
 assert.equal(episode.container.textContent.slice('tv_guide'.length),format(2025,2,3));
});
test('season chip picks the episode airing today by the local date west of UTC',async t=>{
 const previous=process.env.TZ;process.env.TZ='America/Los_Angeles';
 t.after(()=>{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;});
 const episodes=[{air_date:'2025-03-03'},{air_date:'2025-03-10'},{air_date:'2025-03-17'}];
 // Real Season DTOs carry SeriesId (not the series' provider ids): the series is looked up.
 const h=setup(t,{getItem:async(_user,id)=>id==='series'?{Type:'Series',ProviderIds:{Tmdb:'42'}}:{Type:'Season',IndexNumber:1,SeriesId:'series'},data:{episodes}});
 // 20:00 on 10 March in Los Angeles is already 11 March in UTC.
 const RealDate=h.window.Date,now=new RealDate(2025,2,10,20).getTime();assert.equal(new RealDate(now).toISOString().slice(0,10),'2025-03-11');
 h.window.Date=class extends RealDate{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};
 h.api.displayReleaseDate('season',h.container);await h.settle();
 const format=(year,month,day)=>new RealDate(year,month-1,day).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'});
 assert.equal(h.container.textContent.slice('tv_guide'.length),format(2025,3,10));
});
test('malformed external release date cannot inject HTML into details',async t=>{
 const malicious='<img src=x onerror="alert(1)">';const h=setup(t,{data:{results:[{iso_3166_1:'US',release_dates:[{type:3,release_date:malicious}]}]}});h.api.displayReleaseDate('movie',h.container);await h.settle();assert.equal(h.container.querySelector('img'),null);assert.ok(h.container.textContent.includes(malicious));
});
const movie={Type:'Movie',ProviderIds:{Tmdb:'42'}};
const releases={results:[{iso_3166_1:'AU',release_dates:[{type:3,release_date:'2025-03-01'},{type:4,release_date:'2025-04-01'}]}]};
function sessionStub(){let epoch=0;const handlers=[];return {session:{getEpoch:()=>epoch,isCurrent:e=>e===epoch,onUserChange:(key,fn)=>handlers.push(fn)},switchUser(){epoch++;for(const fn of handlers)fn();}};}
test('an expired answer is looked up again',async t=>{
 const h=setup(t,{data:releases});const RealDate=h.window.Date;let now=RealDate.now();
 h.window.Date=class extends RealDate{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};
 h.api.displayReleaseDate('movie',h.container);await h.settle();assert.equal(h.counts().fetchCalls,1);
 now+=2*60*60*1000;h.container.replaceChildren();h.api.displayReleaseDate('movie',h.container);await h.settle();assert.equal(h.counts().fetchCalls,2);
});
test('the chip\'s own lookup failing after a user switch leaves the incoming session uncached',async t=>{
 const item=deferred();const own=sessionStub();let lookup=()=>item.promise;
 const chip=setup(t,{data:releases,getItem:()=>lookup(),JE:{session:own.session}});
 chip.api.displayReleaseDate('movie',chip.container);await chip.settle();own.switchUser();item.reject(new Error('401 Unauthorized'));await chip.settle();
 assert.equal(chip.container.children.length,0);
 lookup=async()=>movie;chip.api.displayReleaseDate('movie',chip.container);await chip.settle();
 assert.equal(chip.container.querySelectorAll('.mediaInfoItem-releaseDate').length,2,'the incoming account gets a fresh lookup');assert.deepEqual(chip.counts(),{itemCalls:2,fetchCalls:1});
});
test('a failed TMDB or series lookup is not kept as "no dates": the next visit asks again and shows them',async t=>{
 let fail=true;const h=setup(t,{fetch:async()=>fail?jsonResponse({},503):jsonResponse(releases)});h.expectConsoleError(/TMDB request failed/);
 h.api.displayReleaseDate('movie',h.container);await h.settle();assert.equal(shownIn(h.container),0);
 fail=false;h.container.replaceChildren(); // the next visit's own row
h.api.displayReleaseDate('movie',h.container);await h.settle();
 assert.equal(h.counts().fetchCalls,2);assert.equal(h.container.querySelectorAll('.mediaInfoItem-releaseDate').length,2);
 // An episode whose series could not be read is not "no dates" either.
 let seriesDown=true;const episode=setup(t,{data:releases,getItem:async(_user,id)=>{if(id==='series'){if(seriesDown)throw new Error('offline');return {Type:'Series',ProviderIds:{Tmdb:'42'}};}return {Type:'Episode',SeriesId:'series',ParentIndexNumber:1,IndexNumber:2};}});
 episode.expectConsoleError(/Error fetching release info/);
 episode.api.displayReleaseDate('episode',episode.container);await episode.settle();assert.equal(shownIn(episode.container),0);
 seriesDown=false;episode.container.replaceChildren();episode.api.displayReleaseDate('episode',episode.container);await episode.settle();assert.equal(episode.counts().fetchCalls,1);
});
