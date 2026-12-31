import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,deferred} from '../../helpers/harness.mjs';
import {everyPageCore} from '../../helpers/every-page-core.mjs';
function setup(t,{settings={},ajax=async()=>({Items:[{Id:'picked',Type:'Movie'}]}),getItem=async()=>null}={}){
 const paths=[],toasts=[],timers=[],intervals=new Set();const h=createHarness({html:'<div id="tray"></div>',apiClient:{ajax:options=>{paths.push(options.url);return ajax(options);},getItem},globals:{setInterval:fn=>{intervals.add(fn);return fn;},clearInterval:fn=>intervals.delete(fn),setTimeout:fn=>{timers.push(fn);return fn;}},JE:{core:everyPageCore(),currentSettings:{randomButtonEnabled:true,randomIncludeMovies:true,randomIncludeShows:true,...settings},t:key=>key,toast:text=>toasts.push(text),icon:()=>'',IconName:{ERROR:'error'},escapeHtml:text=>text,helpers:{}}});
 h.JE.helpers.getHeaderButtonTray=()=>h.document.getElementById('tray');h.load('enhanced/features-random-button.js');t.after(()=>h.close());
 let now=Date.now();h.window.Date.now=()=>now;const later=ms=>{now+=ms;};
 return {...h,paths,toasts,intervals,later,async click(){later(1000);h.document.getElementById('randomItemButton').click();await new Promise(done=>setImmediate(done));while(timers.length)timers.shift()();}};
}
test('random button repeated mounting stays single and disabling removes it',t=>{
 const h=setup(t);h.JE.addRandomButton();h.JE.addRandomButton();assert.equal(h.document.querySelectorAll('#randomItemButton').length,1);h.JE.currentSettings.randomButtonEnabled=false;h.JE.addRandomButton();assert.equal(h.document.querySelector('#randomItemButton'),null);
});
test('random library pick navigates to details and clears loading/animation state',async t=>{
 const h=setup(t);h.JE.addRandomButton();await h.click();assert.match(h.paths[0],/\/Items\?userId=user-a&IncludeItemTypes=Movie,Series&Recursive=true/);assert.match(h.window.location.hash,/id=picked/);assert.equal(h.document.querySelector('button').disabled,false);assert.equal(h.intervals.size,0);assert.deepEqual(h.toasts,['toast_random_item_loaded']);
});
test('random pinned collection includes episodes and falls back when unwatched filter empties it',async t=>{
 const h=setup(t,{settings:{randomSourceId:'collection',randomUnwatchedOnly:true},getItem:async()=>({Id:'collection',Type:'BoxSet',Name:'Collection'}),ajax:async({url})=>url.includes('ParentId=')?{Items:[{Id:'watched',Type:'Movie',UserData:{Played:true}}]}:{Items:[{Id:'eligible',Type:'Series',UserData:{UnplayedItemCount:1}},{Id:'watched-series',Type:'Series',UserData:{UnplayedItemCount:0}}]}});
 h.JE.addRandomButton();await h.click();assert.equal(h.paths.length,2);assert.match(h.paths[0],/Movie,Series,Episode&ParentId=collection/);assert.match(h.window.location.hash,/id=eligible/);assert.deepEqual(h.toasts,['toast_random_source_empty']);
});
test('random missing pinned source falls back with a single explanatory toast',async t=>{
 const h=setup(t,{settings:{randomSourceId:'missing'},getItem:async()=>{throw new Error('404');}});h.JE.addRandomButton();await h.click();assert.match(h.window.location.hash,/id=picked/);assert.deepEqual(h.toasts,['toast_random_source_missing']);
});
test('random metadata failure restores button, which has kept a remote\'s highlight and took no press meanwhile, and stops dice timer',async t=>{
 const answer=deferred(),h=setup(t,{ajax:()=>answer.promise});h.expectConsoleError(/Error fetching random item/);h.JE.addRandomButton();const button=h.document.getElementById('randomItemButton');
 button.focus();await h.click();assert.deepEqual([button.disabled,button.getAttribute('aria-disabled')],[false,'true']);await h.click();assert.equal(h.paths.length,1);
 answer.reject(new Error('offline'));await new Promise(done=>setImmediate(done));assert.equal(button.getAttribute('aria-disabled'),null);assert.equal(h.document.activeElement,button);
 assert.equal(h.document.querySelector('button').disabled,false);assert.equal(h.intervals.size,0);assert.match(h.toasts[0],/offline/);
});

// One question to Jellyfin gives up to a hundred titles in random order. Each press asked again, threw all but one away, and
// kept the button off for another half second.
function many(t,options={}){
 const names=Array.from({length:6},(_,i)=>`film${i}`),items=()=>({Items:names.map(Id=>({Id,Type:'Movie'}))}),asked=[];
 const h=setup(t,{ajax:async()=>items(),...options});Object.assign(h.JE.helpers,{getItemCached:async id=>{asked.push(id);return {Id:id};}});
 h.JE.addRandomButton();const button=h.document.getElementById('randomItemButton');
 const fire=async(type,Kind=h.window.Event)=>{button.dispatchEvent(new Kind(type));await new Promise(done=>setImmediate(done));};
 return {...h,button,fire,asked,opened:()=>/id=(\w+)/.exec(h.window.location.hash)?.[1],at:hash=>{h.window.location.hash=hash;}};
}
test('random asks once for many presses, each opens another title in the same task, and the button is never off',async t=>{
 const h=many(t);await h.click();const seen=[h.opened()];assert.equal(h.paths.length,1);
 for(let press=0;press<5;press++){h.later(300);h.button.click();assert.equal(h.button.disabled,false);seen.push(h.opened());}
 assert.equal(new Set(seen).size,6,'no title twice before all were seen');assert.equal(h.paths.length,1);assert.equal(h.intervals.size,0);
 await h.click();assert.equal(h.paths.length,2,'the next hundred are asked for when these are used up');
});
test('random is ready before the press: resting on the button asks for titles and for the page of the first one',async t=>{
 const h=many(t);await h.fire('pointerenter');assert.equal(h.paths.length,0,'a pointer that only crosses it');
 await h.fire('pointerdown');await h.fire('pointerdown');assert.equal(h.paths.length,1);assert.equal(h.asked.length,1,'the page of one title');
 h.later(1000);h.button.click();assert.equal(h.opened(),h.asked[0]);assert.equal(h.paths.length,1);
});
test('random takes no title drawn for other settings, another page of a scoped button, hidden titles or another user',async t=>{
 const h=many(t);await h.click();
 h.JE.currentSettings.randomUnwatchedOnly=true;await h.click();assert.equal(h.paths.length,2);assert.match(h.paths[1],/IsUnplayed/);
 h.JE.currentSettings.randomScopeCurrentContainer=true;h.at('#/details?id=one');await h.click();assert.equal(h.paths.length,3);
 h.at('#/details?id=two');await h.click();assert.equal(h.paths.length,4);
 h.at('#/home');await h.click();assert.equal(h.paths.length,5);h.at('#/home');await h.click();assert.equal(h.paths.length,5);
 h.window.dispatchEvent(new h.window.Event('je-hidden-content-changed'));h.at('#/home');await h.click();assert.equal(h.paths.length,6,'a title hidden meanwhile is not opened');
 h.window.ApiClient.getCurrentUserId=()=>'somebody-else';h.at('#/home');await h.click();assert.equal(h.paths.length,7);
});
test('random treats a double click as one press, and counts every click of somebody who goes on clicking',async t=>{
 const h=many(t);await h.click();const click=(detail,after)=>{h.later(after);h.button.dispatchEvent(new h.window.MouseEvent('click',{detail,bubbles:true}));return h.opened();};
 const first=click(1,1000);assert.equal(click(2,150),first);
 // The browser goes on counting while each click follows the last one quickly enough.
 const seen=[first,click(3,350),click(4,350),click(5,350)];assert.equal(new Set(seen).size,4);
});
test('random opens one title however long Enter or OK is held on the button',async t=>{
 const h=many(t);await h.click();let opened=0,last=h.opened();
 // What a browser does: a click with every keydown nobody has stopped.
 const enter=(repeat,key='Enter')=>{h.later(400);const event=new h.window.KeyboardEvent('keydown',{key,repeat,bubbles:true,cancelable:true});if(h.button.dispatchEvent(event))h.button.click();if(h.opened()!==last){last=h.opened();opened++;}return event.defaultPrevented;};
 assert.equal(enter(false),false);for(let i=0;i<4;i++)enter(true);assert.equal(opened,1);
 enter(false);assert.equal(opened,2,'the next press counts');assert.equal(enter(true,'Tab'),false,'other keys are not touched');
});
test('random says that a playlist is empty or unavailable only for as long as it is',async t=>{
 const films=[],library=Array.from({length:6},(_,i)=>({Id:`library${i}`,Type:'Movie'}));let there=true;
 const h=many(t,{settings:{randomSourceId:'list'},ajax:async({url})=>({Items:url.includes('ParentId=')?films:library})});
 h.JE.helpers.getItemCached=async id=>{if(id==='list'&&!there)throw new Error('504');return {Id:id,Type:'Playlist',Name:'Evening'};};
 await h.click();assert.match(h.opened(),/library/);
 films.push({Id:'mine1',Type:'Movie'},{Id:'mine2',Type:'Movie'});await h.click();assert.match(h.opened(),/mine/);
 assert.deepEqual(h.toasts,['toast_random_source_empty','toast_random_item_loaded']);
 there=false;h.JE.currentSettings.randomIncludeShows=false;await h.click();assert.match(h.opened(),/library/);
 there=true;await h.click();assert.match(h.opened(),/mine/);
 assert.deepEqual(h.toasts.slice(2),['toast_random_source_missing','toast_random_item_loaded']);
 // Only pointed at: good for the press that follows, not for one much later.
 there=false;h.JE.currentSettings.randomIncludeShows=true;await h.fire('pointerdown');there=true;h.later(6000);h.button.click();await new Promise(done=>setImmediate(done));assert.match(h.opened(),/mine/);
});
test('random opens nothing while neither movies nor shows are chosen, and says so: without a kind Jellyfin would give any item there is',async t=>{
 const h=many(t,{settings:{randomIncludeMovies:false,randomIncludeShows:false}});await h.fire('pointerdown');await h.click();
 assert.deepEqual(h.paths,[]);assert.equal(h.opened(),undefined);assert.deepEqual(h.toasts,['toast_at_least_one_item_type']);
 h.JE.currentSettings.randomIncludeShows=true;await h.click();assert.match(h.paths[0],/IncludeItemTypes=Series&/);assert.ok(h.opened());
});
test('random opens no title that was hidden after the titles were drawn, before the server knows it',async t=>{
 const hidden=new Set(),settings={filterLibrary:true};const h=many(t);h.JE.hiddenContent={getSettings:()=>settings,isHidden:id=>hidden.has(id)};
 await h.click();const first=h.opened();for(let i=0;i<6;i++)hidden.add(`film${i}`);const left=[0,1,2,3,4,5].map(i=>`film${i}`).filter(id=>id!==first);hidden.delete(left[3]);
 await h.click();assert.equal(h.opened(),left[3]);assert.equal(h.paths.length,1);
 // Somebody who hides titles elsewhere only, not in the libraries, goes on getting them.
 settings.filterLibrary=false;h.window.dispatchEvent(new h.window.Event('je-hidden-content-changed'));for(let i=0;i<6;i++)hidden.add(`film${i}`);
 await h.click();const seen=h.opened();await h.click();assert.notEqual(h.opened(),seen);assert.equal(h.paths.length,2);
});
test('random reads the next page ahead behind a press only while the pointer is still on the button',async t=>{
 const h=many(t);await h.fire('pointerenter');await h.fire('pointerdown');await h.click();const read=h.asked.length;assert.equal(read,2,'the one that is open and the next');
 await h.fire('pointerleave');await h.click();assert.equal(h.asked.length,read,'a finger that is gone points at nothing');
});
/** A slow answer, given once somebody has done something else. */
const late=(h,answer)=>async meanwhile=>{await h.click();assert.equal(h.paths.length,1);meanwhile();answer.resolve({Items:[{Id:'late',Type:'Movie'}]});await new Promise(done=>setImmediate(done));await new Promise(done=>setImmediate(done));};
for(const scoped of [true,false])test(`random takes nobody away who went on to another page during a slow answer${scoped?', of the collection they came from':''}`,async t=>{
 const answer=deferred(),h=many(t,{settings:{randomScopeCurrentContainer:scoped},ajax:()=>answer.promise});h.JE.helpers.getItemCached=async id=>({Id:id,Type:'BoxSet',Name:id});
 h.at('#/details?id=A');await late(h,answer)(()=>h.at('#/details?id=B'));
 assert.equal(h.opened(),'B');assert.deepEqual(h.toasts,[]);assert.equal(h.button.getAttribute('aria-disabled'),null);assert.equal(h.intervals.size,0);
});
test('random opens nothing after a slow answer once its button was switched off or asks for other titles',async t=>{
 for(const [setting,value] of [['randomButtonEnabled',false],['randomUnwatchedOnly',true]]){
  const answer=deferred(),h=many(t,{ajax:()=>answer.promise});h.at('#/home');
  await late(h,answer)(()=>{h.JE.currentSettings[setting]=value;h.JE.addRandomButton();});assert.equal(h.window.location.hash,'#/home',setting);
 }
});
test('random for unwatched titles opens none that was watched after they were drawn',async t=>{
 const watched=new Set(),heard=new Set(),h=many(t,{settings:{randomUnwatchedOnly:true},ajax:async()=>({Items:['one','two'].filter(id=>!watched.has(id)).map(Id=>({Id,Type:'Movie',UserData:{Played:false}}))})});
 h.window.ApiClient.subscribe=(types,fn)=>{assert.deepEqual([...types],['UserDataChanged']);heard.add(fn);return()=>heard.delete(fn);};
 await h.fire('pointerdown');await h.fire('pointerdown');const next=h.asked[0];
 watched.add(next);for(const fn of heard)fn({MessageType:'UserDataChanged',Data:{UserDataList:[{ItemId:next,Played:true}]}});
 await h.click();assert.ok(h.opened());assert.notEqual(h.opened(),next,'the one that is watched');assert.equal(heard.size,1,'it goes on listening, once');
 h.window.dispatchEvent(new h.window.Event('je-hidden-content-changed'));assert.equal(heard.size,0,'nothing is drawn: nothing to listen for');
 // Whoever takes watched ones as well keeps what was drawn.
 const all=many(t);let listens=0;all.window.ApiClient.subscribe=()=>{listens++;};await all.click();assert.equal(listens,0);
});
