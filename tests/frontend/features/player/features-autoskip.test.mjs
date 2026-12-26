import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,deferred} from '../../helpers/harness.mjs';
import {advance} from '../../helpers/runtime/clock.mjs';
function setup(t){const h=createHarness();t.after(()=>h.close());h.load('enhanced/player/auto-skip.js');return {...h,api:h.JE.internals.autoSkip};}
for(const [src,expected] of [['/Videos/a/stream?StartTimeTicks=100000000',100000000],['/Videos/a/stream?starttimeticks=100&CopyTimestamps=True',0],['/Videos/a/master.m3u8?StartTimeTicks=100',0],['/Videos/a/stream?StartTimeTicks=100&Static=true',0],['blob:test',0],['/Videos/a/stream?StartTimeTicks=-10',0]]){
 test(`auto-skip transcode offset ${src}`,t=>{const h=setup(t);assert.equal(h.api.parseTranscodeOffsetTicksFromSrc(src),expected);});
}
async function engine(t,{segments=[{Id:'intro',Type:'Intro',StartTicks:100000000,EndTicks:200000000}],fetchSegments,offset=0,duration=100}={}){
 const h=setup(t);const skipped=[];let item='first';let loads=0;
 const video=h.document.createElement('video');Object.defineProperty(video,'duration',{value:duration});
 const e=h.api.createAutoSkipEngine({shouldSkipType:type=>type==='Intro',resolveItemId:()=>item,fetchSegments:fetchSegments|| (async()=>{loads++;return segments;}),getPositionOffsetTicks:()=>offset,onSkipped:s=>skipped.push(s.Id)});
 e.attach(video);await new Promise(done=>setImmediate(done));
 return {...h,e,video,skipped,loads:()=>loads,setItem:id=>{item=id;},tick(time){video.currentTime=time;video.dispatchEvent(new h.window.Event('timeupdate'));}};
}
test('auto-skip honors exact boundaries, clamps duration and ignores unsupported segments',async t=>{
 const h=await engine(t,{duration:18});h.tick(9);assert.equal(h.video.currentTime,9);h.tick(10);assert.equal(h.video.currentTime,18);assert.deepEqual(h.skipped,['intro']);
});
test('auto-skip backward entry is ignored, while a fresh replay skips again',async t=>{
 const h=await engine(t);h.tick(9);h.tick(10);assert.equal(h.video.currentTime,20);
 h.tick(21);h.tick(12);assert.equal(h.video.currentTime,12);h.tick(13);assert.equal(h.video.currentTime,13);
 h.e.detach();h.e.attach(h.video);await new Promise(done=>setImmediate(done));
 h.tick(9);h.tick(10);assert.equal(h.video.currentTime,20);assert.equal(h.skipped.length,2);
});
test('auto-skip repeated attach fetches once and detach removes timeupdate behavior',async t=>{
 const h=await engine(t);h.e.attach(h.video);h.e.attach(h.video);assert.equal(h.loads(),1);
 h.e.detach();h.e.detach();h.tick(10);assert.equal(h.video.currentTime,10);assert.deepEqual(h.skipped,[]);
});
test('auto-skip converts absolute segment end to progressive element clock',async t=>{
 const h=await engine(t,{offset:100000000});h.tick(0);assert.equal(h.video.currentTime,10);
});
test('auto-skip ignores missing end, short segments, unsupported types and reversed boundaries',async t=>{
 const h=await engine(t,{segments:[{Type:'Intro',StartTicks:0},{Type:'Intro',StartTicks:0,EndTicks:5000000},{Type:'Recap',StartTicks:10000000,EndTicks:50000000},{Type:'Intro',StartTicks:60000000,EndTicks:50000000}]});
 for(const pos of [0,1,2,6]){h.tick(pos);assert.equal(h.video.currentTime,pos);}assert.deepEqual(h.skipped,[]);
});
test('old-item segment response cannot seek after playback identity changes',async t=>{
 const first=deferred(),second=deferred();const h=await engine(t,{fetchSegments:id=>id==='first'?first.promise:second.promise});
 const settle=()=>new Promise(done=>setImmediate(done));
 h.setItem('second');h.tick(0);
 // The current item's answer lands first; the stale one must not replace it afterwards.
 second.resolve([]);await settle();
 first.resolve([{Id:'intro',Type:'Intro',StartTicks:100000000,EndTicks:200000000}]);await settle();
 h.tick(9);h.tick(10);assert.equal(h.video.currentTime,10);assert.deepEqual(h.skipped,[]);
});
test('session resolver coalesces source probes and discards old-source results',async t=>{
 const h=setup(t);const first=deferred();let calls=0;
 const resolve=h.api.createSessionItemResolver({parseFromSrc:()=>null,fallbackId:()=>null,probeNowPlayingId:()=>{calls++;return calls===1?first.promise:Promise.resolve('new');}});
 const video={currentSrc:'blob:first',duration:100};assert.equal(resolve(video),null);assert.equal(resolve(video),null);assert.equal(calls,1);
 video.currentSrc='blob:second';resolve(video);first.resolve('old');await new Promise(done=>setImmediate(done));
 assert.equal(resolve(video),null);await new Promise(done=>setImmediate(done));assert.equal(calls,2);
 // Nobody found out what the first source was: a name so soon after it may still be that one's.
 assert.equal(resolve(video),null);await advance(8000);resolve(video);await new Promise(done=>setImmediate(done));assert.equal(resolve(video),'new');assert.equal(calls,3);
});
test('auto-skip skips a recap, preview or commercial only while its own setting is on, and names it (upstream b6bc98e0)',async t=>{
 const ITEM='0123456789abcdef0123456789abcdef';const toasts=[];
 const segments=[{Id:'r',Type:'Recap',StartTicks:10e7,EndTicks:20e7},{Id:'c',Type:'Commercial',StartTicks:30e7,EndTicks:40e7},{Id:'p',Type:'Preview',StartTicks:50e7,EndTicks:60e7},{Id:'u',Type:'Unknown',StartTicks:70e7,EndTicks:80e7}];
 const h=createHarness({JE:{currentSettings:{autoSkipRecap:true,autoSkipPreview:true,autoSkipCommercial:false},t:(k,a)=>a?`${k}:${JSON.stringify(a)}`:k,toast:m=>toasts.push(m),
  core:{api:{jf:async url=>{assert.equal(url,`/MediaSegments/${ITEM}`);return {Items:segments};}}}}});
 t.after(()=>h.close());h.load('enhanced/player/auto-skip.js');
 const video=h.document.createElement('video');Object.defineProperty(video,'duration',{value:100});Object.defineProperty(video,'currentSrc',{value:`/Videos/${ITEM}/stream.mp4`});
 h.JE.internals.player={getVideo:()=>video,getCurrentVideoItemId:()=>null};
 h.JE.initializeAutoSkipObserver();await new Promise(done=>setImmediate(done));
 const tick=time=>{video.currentTime=time;video.dispatchEvent(new h.window.Event('timeupdate'));};
 tick(15);assert.equal(video.currentTime,20);
 tick(35);assert.equal(video.currentTime,35,'commercials stay while their setting is off');
 tick(55);assert.equal(video.currentTime,60);
 tick(75);assert.equal(video.currentTime,75,'a type with no setting is never skipped');
 assert.deepEqual(toasts,['toast_auto_skipped_segment:{"segment":"segment_recap"}','toast_auto_skipped_segment:{"segment":"segment_preview"}']);
 for(const type of ['constructor','toString','__proto__'])assert.equal(h.JE.internals.autoSkip.segmentTypeEnabled(type),false);
});
/** A converted film (blob:) on a device without an open socket. `x` is what plays and what the server says; `read` the films whose segments were asked for. */
function converted(t,start={}){
 const x={source:'blob:one',duration:100,film:null,user:'alice',asked:[],gate:Promise.resolve(),...start};
 const h=createHarness({JE:{currentSettings:{autoSkipIntro:true},t:k=>k,toast:()=>{},session:{getEpoch:()=>0,isCurrent:()=>true,getUserId:()=>x.user,onUserChange(){}},
  core:{api:{jf:async url=>{x.asked.push(url);
   if(url.startsWith('/MediaSegments/'))return {Items:[{Id:'i',Type:'Intro',StartTicks:10e7,EndTicks:20e7}]};
   await x.gate;return x.film&&new URL(url,'http://jellyfin.test').searchParams.get('DeviceId')==='my device'?[{DeviceId:'my device',NowPlayingItem:x.film}]:[];}}}},
  apiClient:{deviceId:()=>'my device'}});
 t.after(()=>h.close());h.load('enhanced/player/auto-skip.js');
 const video=h.document.createElement('video');Object.defineProperty(video,'duration',{get:()=>x.duration});Object.defineProperty(video,'currentSrc',{get:()=>x.source});
 h.JE.internals.player={getVideo:()=>video,getCurrentVideoItemId:()=>null};h.JE.initializeAutoSkipObserver();
 const tick=async time=>{video.currentTime=time;video.dispatchEvent(new h.window.Event('timeupdate'));for(let i=0;i<5;i++)await new Promise(done=>setImmediate(done));};
 /** Plays on before the intro for so many times 1.1 seconds. */
 const play=async times=>{for(let i=0;i<times;i++){await advance(1100);await tick(1+i/100);}};
 return {x,video,tick,play,read:()=>x.asked.filter(url=>url.startsWith('/MediaSegments/')).map(url=>url.slice(15)),next:(source,film)=>{x.source=source;x.film=film;x.asked.length=0;}};
}
const film=(letter,seconds=100)=>({Id:letter.repeat(32),RunTimeTicks:seconds*1e7});
test('auto-skip knows a converted film on a device without an open socket, and asks nothing for somebody who left',async t=>{
 const answer=deferred(),{x,video,tick,play,read}=converted(t,{gate:answer.promise,film:film('a')});
 await tick(1);x.user='bob';answer.resolve();await tick(2);
 assert.deepEqual(x.asked,['/Sessions?DeviceId=my%20device'],'the film of whoever left is not looked up');
 x.user='alice';await play(2);await tick(12);assert.deepEqual(read(),[film('a').Id]);assert.equal(video.currentTime,20);
});
test('auto-skip never takes the times of the film before, and finds the new one when the server names it late',async t=>{
 const {x,video,tick,play,read,next}=converted(t,{film:film('f',5000)});
 // An app was killed: the server still has its film, which is longer than what plays.
 await tick(1);x.film=film('a');await play(2);assert.deepEqual(read(),[film('a').Id]);
 // "Next episode": the server names the old one a moment longer, as long as the new one, which has no length yet at first.
 next('blob:two',film('a'));x.duration=NaN;await tick(0);assert.deepEqual(x.asked,[],'nothing to compare it with yet');
 x.duration=100;await tick(0);await tick(1);assert.deepEqual([x.asked.length,read()],[1,[]],'the old one is not taken, and the server not asked at every tick');
 x.film=film('b');await play(2);await tick(12);assert.deepEqual(read(),[film('b').Id]);assert.equal(video.currentTime,20);
 // The same film in another quality: known again once the server would have forgotten the old one.
 next('blob:three',film('b'));await tick(1);await play(4);assert.deepEqual(read(),[]);await play(8);assert.deepEqual(read(),[film('b').Id]);
 // Twice "next episode": nobody found out what the first of them was, so its name counts no more than that of the one before.
 next('blob:four',film('b'));await tick(1);next('blob:five',film('c'));await tick(1);
 // Clearing up, the server forgets the new one too, until the next report ten seconds later.
 x.film=null;await play(9);assert.deepEqual(read(),[]);
 x.film=film('d');await play(3);await tick(12);assert.deepEqual(read(),[film('d').Id]);assert.equal(video.currentTime,20);
 assert.ok(x.asked.length<=7,'the server is not asked all the time');
});
