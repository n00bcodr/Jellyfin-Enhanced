import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHarness} from '../../helpers/harness.mjs';
function setup(t,html='<video></video>'){
 const toasts=[];const h=createHarness({html,JE:{currentSettings:{},t:(key,args)=>args?`${key}:${JSON.stringify(args)}`:key,toast:text=>toasts.push(text)}});t.after(()=>h.close());h.load('enhanced/player/playback.js');return {...h,toasts,video:h.document.querySelector('video')};
}
test('playback speed steps, clamps at supported limits and resets',t=>{
 const h=setup(t);h.JE.adjustPlaybackSpeed('increase');assert.equal(h.video.playbackRate,1.25);h.JE.adjustPlaybackSpeed('decrease');assert.equal(h.video.playbackRate,1);h.video.playbackRate=2;h.JE.adjustPlaybackSpeed('increase');assert.equal(h.video.playbackRate,2);h.video.playbackRate=0.25;h.JE.adjustPlaybackSpeed('decrease');assert.equal(h.video.playbackRate,0.25);h.JE.resetPlaybackSpeed();assert.equal(h.video.playbackRate,1);
});
test('playback controls without a video or an OSD say they are not available with this player',async t=>{
 // No <video> (a native-shell player such as Jellyfin Desktop's mpv) and no OSD to drive instead.
 const h=setup(t,'');h.JE.adjustPlaybackSpeed('increase');h.JE.resetPlaybackSpeed();h.JE.jumpToLastPosition();
 for(let i=0;i<20&&h.toasts.length<3;i++)await new Promise(done=>setTimeout(done,5));
 assert.deepEqual(h.toasts,Array(3).fill('{{icon:info}} Not available with this player'));
});
test('the percentage shortcut only shows its message and the last-position tracker is consumed once',t=>{
 const h=setup(t);Object.defineProperty(h.video,'duration',{value:200});h.JE.jumpToPercentage(25);assert.equal(h.video.currentTime,0,'jellyfin-web does the seek');assert.equal(h.toasts.at(-1),'toast_jumped_to:{"percent":25}');h.video.currentTime=50;h.JE.attachSeekTracker(h.video);h.JE.attachSeekTracker(h.video);h.video.dispatchEvent(new h.window.Event('timeupdate'));h.video.currentTime=100;h.video.dispatchEvent(new h.window.Event('seeking'));h.JE.jumpToLastPosition();assert.equal(h.video.currentTime,50);h.video.currentTime=80;h.JE.jumpToLastPosition();assert.equal(h.video.currentTime,80);
});
test('aspect cycle stores the native setting and fits a graphical subtitle canvas too',t=>{
 const h=setup(t,'<div><video></video><canvas></canvas></div>'),canvas=h.document.querySelector('canvas');
 const modes=[0,1,2].map(()=>{h.JE.cycleAspect();return [h.window.localStorage.getItem('aspectRatio'),h.video.style.objectFit,canvas.style.objectFit];});
 assert.deepEqual(modes,[['cover','cover','cover'],['fill','fill','fill'],['auto','','contain']]);
});
test('player item identity comes from the video route id',t=>{
 const h=setup(t);h.window.location.hash='#!/video?id=route-item';assert.equal(h.JE.internals.player.getCurrentVideoItemId(),'route-item');
});
test('optional player buttons follow their settings, are added once and run their action',t=>{
 const h=setup(t,'<video></video><div class="videoOsdBottom"><div><button class="btnPip hide"></button><button class="btnVideoOsdSettings"></button></div></div>');
 let touch=false;h.window.matchMedia=query=>({matches:touch&&query==='(pointer: coarse)'});
 let pip=0,jumps=0;const ids=()=>[...h.document.querySelectorAll('[id^="je-"][type="button"]')].map(b=>b.id);
 Object.defineProperty(h.document,'pictureInPictureEnabled',{value:true,configurable:true});
 h.video.requestPictureInPicture=()=>{pip++;return Promise.resolve();};h.JE.jumpToLastPosition=()=>jumps++;
 h.JE.addPlayerButtons();assert.deepEqual(ids(),[]);
 h.JE.currentSettings={pipButtonEnabled:true,jumpBackButtonEnabled:true};h.JE.addPlayerButtons();assert.deepEqual(ids(),[],'not with a mouse');
 touch=true;h.JE.addPlayerButtons();h.JE.addPlayerButtons();
 assert.deepEqual(ids(),['je-pip-button','je-jump-back-button']);
 for(const id of ids())h.document.getElementById(id).click();assert.deepEqual([pip,jumps],[1,1]);
 h.document.querySelector('.btnPip').classList.remove('hide');h.JE.addPlayerButtons();assert.deepEqual(ids(),['je-jump-back-button'],'the native PiP button wins');
 h.JE.currentSettings={};h.JE.addPlayerButtons();assert.deepEqual(ids(),[]);
});
test('the Audio Menu shortcut does nothing until assigned, then opens the audio menu once',t=>{
 const state={activeShortcuts:{AudioMenu:''}};let opened=0;
 const h=createHarness({html:'<button class="btnAudio"></button>',JE:{currentSettings:{},state,t:key=>key,isVideoPage:()=>true,keyCombo:e=>e.key.toUpperCase()}});t.after(()=>h.close());h.load('enhanced/player/playback.js');h.load('enhanced/events.js');
 h.document.querySelector('.btnAudio').addEventListener('click',()=>opened++);
 const press=()=>h.JE.keyListener(new h.window.KeyboardEvent('keydown',{key:'u'}));
 press();assert.equal(opened,0);state.activeShortcuts.AudioMenu='U';press();assert.equal(opened,1);
 h.document.body.insertAdjacentHTML('beforeend','<div class="actionSheet"></div>');press();assert.equal(opened,1);
});
test('a track menu opened while the controls are hidden shows them until the sheet is up',async t=>{
 let sheetUp;const h=createHarness({html:'<div class="videoOsdBottom videoOsdBottom-hidden hide"><button class="btnAudio"></button></div>',JE:{currentSettings:{},t:key=>key,core:{dom:{waitForElement:()=>new Promise(done=>{sheetUp=done;})}}}});t.after(()=>h.close());h.load('enhanced/player/playback.js');
 const osd=h.document.querySelector('.videoOsdBottom');let shownAtClick;h.document.querySelector('.btnAudio').addEventListener('click',()=>{shownAtClick=osd.className;});
 h.JE.openTrackMenu('button.btnAudio','toast_no_audio_tracks_found');assert.equal(shownAtClick,'videoOsdBottom');
 sheetUp();await new Promise(done=>setTimeout(done,0));assert.deepEqual([...osd.classList].sort(),['hide','videoOsdBottom','videoOsdBottom-hidden']);
});
test('a track menu whose button the player hides shows the no tracks toast, and the shown button of several opens it',t=>{
 const toasts=[];const h=createHarness({html:'<div class="videoOsdBottom"><button class="btnAudio" style="display:none"></button><button class="btnSubtitles" style="display:none"></button><button class="btnSubtitles"></button></div>',JE:{currentSettings:{},t:key=>key,toast:m=>toasts.push(m)}});t.after(()=>h.close());h.load('enhanced/player/playback.js');
 let audio=0;const subs=[];h.document.querySelector('.btnAudio').addEventListener('click',()=>audio++);h.document.querySelectorAll('.btnSubtitles').forEach((b,i)=>b.addEventListener('click',()=>subs.push(i)));
 h.JE.openTrackMenu('button.btnAudio','toast_no_audio_tracks_found');assert.equal(audio,0);assert.deepEqual(toasts,['toast_no_audio_tracks_found']);
 h.JE.openTrackMenu('button.btnSubtitles','toast_no_subtitles_found');assert.deepEqual(subs,[1]);assert.equal(toasts.length,1);
});
test('disabling Jump to % keeps number keys from jellyfin-web; enabled, they pass through',t=>{
 const state={activeShortcuts:{JumpToPercentage:'0-9'}};const jumps=[],host=[];
 const h=createHarness({JE:{currentSettings:{},state,t:key=>key,isVideoPage:()=>true,keyCombo:e=>e.key,jumpToPercentage:p=>jumps.push(p)}});t.after(()=>h.close());h.load('enhanced/events.js');
 h.document.addEventListener('keydown',h.JE.keyListener,true);h.document.addEventListener('keydown',e=>host.push(e.key));
 const press=(key,code,extra)=>h.document.body.dispatchEvent(new h.window.KeyboardEvent('keydown',{key,code,bubbles:true,...extra}));
 press('5','Digit5');assert.deepEqual([jumps,host],[[50],['5']]);
 state.activeShortcuts.JumpToPercentage='';host.length=0;
 press('5','Digit5');press('7','Numpad7');press('%','Digit5',{shiftKey:true});assert.deepEqual(host,[]);
 press('ArrowLeft','Numpad4');press('5','Digit5',{ctrlKey:true});assert.deepEqual(host,['ArrowLeft','5'],'navigation and browser shortcuts still pass');
 assert.deepEqual(jumps,[50]);
});
