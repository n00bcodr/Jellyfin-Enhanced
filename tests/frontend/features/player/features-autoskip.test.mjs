import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,deferred} from '../../helpers/harness.mjs';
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
 const video={currentSrc:'blob:first'};assert.equal(resolve(video),null);assert.equal(resolve(video),null);assert.equal(calls,1);
 video.currentSrc='blob:second';resolve(video);first.resolve('old');await new Promise(done=>setImmediate(done));
 assert.equal(resolve(video),null);await new Promise(done=>setImmediate(done));assert.equal(resolve(video),'new');assert.equal(calls,2);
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
