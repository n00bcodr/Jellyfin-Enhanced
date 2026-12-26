import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,deferred} from '../helpers/harness.mjs';
function setup(t,enabled=true){
 let subscriptions=0,releases=0;const handlers=[];const h=createHarness({JE:{session:{onUserChange:(key,fn)=>handlers.push(fn)},currentSettings:{pauseScreenEnabled:enabled,pauseScreenDelaySeconds:0},t:key=>key,helpers:{onBodyMutation:()=>{subscriptions++;return {unsubscribe:()=>releases++};}}}});
 h.window.localStorage.setItem('jellyfin_credentials',JSON.stringify({Servers:[{Id:'wrong',UserId:'other',AccessToken:'wrong'},{Id:'server-a',UserId:'user-a',AccessToken:'test'}]}));
 h.load('core/ui-kit.js');h.load('enhanced/player/now-playing.js');h.load('enhanced/player/pausescreen.js');t.after(()=>h.close());return {...h,switchUser:()=>handlers.forEach(fn=>fn()),counts:()=>({subscriptions,releases})};
}
test('disabled pause screen creates no DOM or observers',t=>{const h=setup(t,false);h.JE.initializePauseScreen();assert.equal(h.JE.pauseScreenInstance,undefined);assert.deepEqual(h.counts(),{subscriptions:0,releases:0});});
test('pause screen uses active server credentials and has one instance after repeated initialization',t=>{
 const h=setup(t);h.JE.initializePauseScreen();const first=h.JE.pauseScreenInstance;assert.equal(first.userId,'user-a');assert.equal(first.token,'test');
 h.JE.initializePauseScreen();assert.equal(h.document.querySelectorAll('#pause-screen-overlay').length,1);assert.deepEqual(h.counts(),{subscriptions:1,releases:0});
 h.JE.pauseScreenInstance.destroy();assert.equal(h.document.querySelector('#pause-screen-overlay'),null);assert.deepEqual(h.counts(),{subscriptions:1,releases:1});
});
test('pause overlay restores focus and destroy removes keyboard capture',t=>{
 const h=setup(t);h.document.body.innerHTML='<button id="prior">Prior</button>';h.JE.initializePauseScreen();const p=h.JE.pauseScreenInstance;const prior=h.document.getElementById('prior');prior.focus();p.showOverlay();
 assert.equal(p.overlay.getAttribute('aria-hidden'),'false');assert.equal(h.document.activeElement,p.overlayContent);p.hideOverlay();assert.equal(h.document.activeElement,prior);
 p.showOverlay();p.destroy();p.overlay.setAttribute('aria-hidden','false');const event=new h.window.KeyboardEvent('keydown',{code:'Space',bubbles:true,cancelable:true});h.document.dispatchEvent(event);assert.equal(event.defaultPrevented,false);
});
test('pause metadata renders untrusted rating and overview as text',async t=>{
 const h=setup(t);h.JE.initializePauseScreen();const p=h.JE.pauseScreenInstance;p.firstAvailableBlobURL=async()=>null;
 const malicious='<img src=x onerror="alert(1)">';await p.displayItemInfo({OfficialRating:malicious,Overview:malicious,RunTimeTicks:54000000000},'http://local','item');
 assert.equal(p.overlayPlot.textContent,malicious);assert.equal(p.overlayDetails.querySelector('img'),null);assert.match(p.overlayDetails.textContent,/1h 30m/);assert.ok(p.overlayDetails.textContent.includes(malicious));
});
test('pause metadata failure shows translated fallback and clears previous text',async t=>{
 const h=setup(t);h.JE.initializePauseScreen();const p=h.JE.pauseScreenInstance;p.overlayPlot.textContent='old';p.fetchWithRetry=async()=>{throw new Error('offline');};h.expectConsoleError(/Error fetching item info/);await p.fetchItemInfo('item');assert.equal(p.overlayPlot.textContent,'pausescreen_fetch_error');
});

test('pause initialization after external overlay removal releases original observers',t=>{
 const h=setup(t);h.JE.initializePauseScreen();h.JE.pauseScreenInstance.overlay.remove();h.JE.initializePauseScreen();assert.deepEqual(h.counts(),{subscriptions:2,releases:1});
});
test('pause metadata arriving after user switch cannot restore old-user data',async t=>{
 const h=setup(t);h.JE.initializePauseScreen();const p=h.JE.pauseScreenInstance;const pending=deferred();p.fetchWithRetry=()=>pending.promise;p.firstAvailableBlobURL=async()=>null;
 h.window.ApiClient.serverAddress=()=> 'http://local';p.showOverlay();const request=p.fetchItemInfo('secret');h.switchUser();pending.resolve({Overview:'old-user secret'});await request;
 assert.equal(p.overlay.getAttribute('aria-hidden'),'true');assert.equal(p.overlayPlot.textContent,'');assert.equal(p.itemCache.size,0);
});
test('pause overlay keeps remote keys on TV layout and Back closes only the overlay',t=>{
 const h=setup(t);h.JE.initializePauseScreen();const p=h.JE.pauseScreenInstance;h.document.documentElement.classList.add('layout-tv');
 let reached=0;h.document.addEventListener('keydown',()=>reached++);
 const press=(init)=>{const e=new h.window.KeyboardEvent('keydown',{bubbles:true,cancelable:true,...init});h.document.dispatchEvent(e);return e;};
 p.showOverlay();
 for(const key of ['ArrowRight','ArrowLeft','ArrowDown','ArrowUp'])assert.equal(press({key}).defaultPrevented,true,key);
 assert.equal(reached,0);
 press({key:'ArrowRight'});assert.equal(h.document.activeElement,p.closeButton);
 press({key:'ArrowLeft'});assert.equal(h.document.activeElement,p.overlayContent);
 press({key:'ArrowUp'});press({key:'Enter',code:'Enter'});assert.equal(p.overlay.getAttribute('aria-hidden'),'true');assert.equal(p._dismissedThisPause,true);
 p._dismissedThisPause=false;p.showOverlay();press({key:'Escape'});assert.equal(p.overlay.getAttribute('aria-hidden'),'true');assert.equal(p._dismissedThisPause,true);
 p._dismissedThisPause=false;p.showOverlay();press({key:'Unidentified',keyCode:10009});assert.equal(p.overlay.getAttribute('aria-hidden'),'true');
 assert.equal(reached,0);
});
test('pause overlay leaves arrow keys alone outside the TV layout',t=>{
 const h=setup(t);h.JE.initializePauseScreen();const p=h.JE.pauseScreenInstance;p.showOverlay();
 const e=new h.window.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true});h.document.dispatchEvent(e);
 assert.equal(e.defaultPrevented,false);assert.equal(p.overlay.getAttribute('aria-hidden'),'false');
});

const A='a'.repeat(32),B='b'.repeat(32);
const src=id=>`http://jellyfin.test/Videos/${id}/stream.mp4?static=true`;
const flush=(ms=30)=>new Promise(resolve=>setTimeout(resolve,ms));
function playing(t,{current=src(A),sessions=null}={}){
 const h=setup(t);
 h.window.ApiClient.serverAddress=()=>'http://jellyfin.test';h.window.ApiClient.deviceId=()=>'device-1';
 h.window.ApiClient.ajax=async()=>sessions;
 h.JE.initializePauseScreen();const p=h.JE.pauseScreenInstance;
 p.firstAvailableBlobURL=async()=>null;p.fetchWithRetry=async url=>({Overview:'overview '+(url.includes(A)?'A':url.includes(B)?'B':'?')});
 h.document.body.innerHTML=`<div class="videoOsdBottom"><button class="btnUserRating" data-id="${A}"></button></div><div class="videoPlayerContainer"><video></video></div>`;
 const video=h.document.querySelector('video');let currentSrc=current,paused=false;
 Object.defineProperty(video,'currentSrc',{get:()=>currentSrc});Object.defineProperty(video,'paused',{get:()=>paused});Object.defineProperty(video,'duration',{get:()=>2700});
 return {h,p,video,setSource:value=>{currentSrc=value;},pause:async()=>{paused=true;video.dispatchEvent(new h.window.Event('pause'));await flush();},overlay:()=>p.overlay.getAttribute('aria-hidden'),plot:()=>p.overlayPlot.textContent};
}
test('the pause screen listens for interaction only while there is a video',async t=>{
 const x=playing(t);const {h,p}=x;
 const interact=type=>{p.lastUserInteractionAt=0;h.document.dispatchEvent(new h.window.Event(type,{bubbles:true}));return p.lastUserInteractionAt>0;};
 for(const type of ['wheel','mousedown','click','touchstart','touchmove','keydown'])assert.equal(interact(type),false,`no video: ${type} is not listened for`);
 p.checkForVideoChanges();await flush();
 for(const type of ['wheel','mousedown','click','touchstart','touchmove','keydown'])assert.equal(interact(type),true,`a video: ${type} counts as interaction`);
 const move=(x,y)=>{p.lastUserInteractionAt=0;h.document.dispatchEvent(new h.window.MouseEvent('mousemove',{bubbles:true,clientX:x,clientY:y}));return p.lastUserInteractionAt>0;};
 assert.equal(move(10,10),false,'the first movement only records where the pointer is');
 assert.equal(move(14,14),false,'a small movement is ignored');
 assert.equal(move(60,60),true,'a real movement counts');
 h.document.body.innerHTML='';p.checkForVideoChanges();
 assert.equal(interact('wheel'),false,'the video is gone: nothing is listened for');
 assert.equal(move(200,200),false);
 // A second video is listened for again, and teardown stops it.
 h.document.body.innerHTML='<div class="videoPlayerContainer"><video></video></div>';p.checkForVideoChanges();await flush();
 assert.equal(interact('wheel'),true);
 p.destroy();assert.equal(interact('wheel'),false);
});
test('a source change on the same video element drops the previous item before the next pause',async t=>{
 const x=playing(t);x.p.checkForVideoChanges();await flush();
 assert.equal(x.plot(),'overview A');
 x.setSource(src(B));x.video.dispatchEvent(new x.h.window.Event('loadstart'));
 assert.equal(x.p.currentItemId,null);assert.equal(x.plot(),'');
 await x.pause();
 assert.equal(x.p.currentItemId,B);assert.equal(x.plot(),'overview B');assert.equal(x.overlay(),'false');
});
test('the OSD button holding the previous item never decides what the overlay describes',async t=>{
 const x=playing(t,{current:'blob:http://jellyfin.test/1'});x.p.checkForVideoChanges();await flush();
 assert.equal(x.p.currentItemId,null);
 await x.pause();
 assert.equal(x.p.currentItemId,null);assert.equal(x.plot(),'');assert.equal(x.overlay(),'true');
});
test('a blob stream is identified by the one matching server session with the same runtime',async t=>{
 const session=(id,ticks)=>[{DeviceId:'device-1',NowPlayingItem:{Id:id,RunTimeTicks:ticks}},{DeviceId:'other',NowPlayingItem:{Id:A,RunTimeTicks:1}}];
 const ok=playing(t,{current:'blob:http://jellyfin.test/1',sessions:session(B,27000000000)});ok.p.checkForVideoChanges();await ok.pause();
 assert.equal(ok.p.currentItemId,B);assert.equal(ok.plot(),'overview B');assert.equal(ok.overlay(),'false');
 const mismatch=playing(t,{current:'blob:http://jellyfin.test/1',sessions:session(B,36000000000)});mismatch.p.checkForVideoChanges();await mismatch.pause();
 assert.equal(mismatch.p.currentItemId,null);assert.equal(mismatch.overlay(),'true');
 const ambiguous=playing(t,{current:'blob:http://jellyfin.test/1',sessions:[...session(B,27000000000),...session(A,27000000000)]});ambiguous.p.checkForVideoChanges();await ambiguous.pause();
 assert.equal(ambiguous.p.currentItemId,null);assert.equal(ambiguous.overlay(),'true');
});
test('a late response for the previous item cannot fill the overlay after a source change',async t=>{
 const x=playing(t);const gate=deferred();
 x.p.fetchWithRetry=async url=>{if(url.includes(A)){await gate.promise;return {Overview:'overview A'};}return {Overview:'overview B'};};
 x.p.checkForVideoChanges();await flush();
 x.setSource(src(B));x.video.dispatchEvent(new x.h.window.Event('loadstart'));await x.pause();
 gate.resolve();await flush();
 assert.equal(x.p.currentItemId,B);assert.equal(x.plot(),'overview B');
});

test('a JE dialog that handles its own keys keeps the pause screen away and its keys to itself',async t=>{
 const h=setup(t);h.JE.initializePauseScreen();const p=h.JE.pauseScreenInstance;
 const dialog=h.document.createElement('div');dialog.setAttribute('data-je-own-keys','');dialog.innerHTML='<input>';h.document.body.append(dialog);
 // Showing: Space typed in the dialog is not the pause screen's.
 p.showOverlay();const input=dialog.querySelector('input');input.focus();
 const space=new h.window.KeyboardEvent('keydown',{code:'Space',key:' ',bubbles:true,cancelable:true});input.dispatchEvent(space);
 assert.equal(space.defaultPrevented,false);assert.equal(p.overlay.getAttribute('aria-hidden'),'false');
 p.hideOverlay();input.focus();
 // Idle and paused: it waits while the dialog is open, then shows.
 let paused=true;p.currentVideo={paused:true,ended:false,get currentSrc(){return '';}};Object.defineProperty(p.currentVideo,'paused',{get:()=>paused});
 p.lastUserInteractionAt=0;p.pauseScreenDelayMs=0;p._dismissedThisPause=false;p.readyItemId='item';p.currentItemId='item';
 p.schedulePauseOverlayDelay();await new Promise(done=>setTimeout(done,50));
 assert.equal(p.overlay.getAttribute('aria-hidden'),'true');assert.equal(h.document.activeElement,input);
 dialog.remove();await new Promise(done=>setTimeout(done,650));
 assert.equal(p.overlay.getAttribute('aria-hidden'),'false');
 p.destroy();
});

test('other plugins hear each opening and closing once, with the item and an empty slot',async t=>{
 const x=playing(t);const {h,p}=x;const heard=[];h.document.body.append(p.overlay);
 for(const type of ['je:pause-screen-shown','je:pause-screen-hidden'])h.document.addEventListener(type,e=>{
  heard.push([type.slice(16),e.detail.itemId,p.overlay.getAttribute('aria-hidden')]);
  assert.equal(e.detail.container,h.document.getElementById('pause-screen-extensions'));
  if(type.endsWith('shown')){assert.equal(e.detail.container.childNodes.length,0);e.detail.container.append(h.document.createElement('p'));}
 });
 p.checkForVideoChanges();await flush();assert.deepEqual(heard,[],'loading a video closes nothing');
 await x.pause();assert.deepEqual(heard,[['shown',A,'false']]);
 // Interaction while it is open restarts the idle timer: no second opening, slot and focus kept.
 const button=h.document.createElement('button');p.overlayExtensions.append(button);button.focus();
 p.resetPauseScreenTimer();await flush();
 assert.equal(heard.length,1);assert.equal(p.overlayExtensions.childNodes.length,2);assert.equal(h.document.activeElement,button);
 // A source change closes it and still names the title it was open for.
 x.setSource(src(B));x.video.dispatchEvent(new h.window.Event('loadstart'));
 assert.deepEqual(heard.slice(1),[['hidden',A,'true']]);
 p.hideOverlay();assert.equal(heard.length,2,'closing a closed pause screen is not announced');
 await x.pause();assert.deepEqual(heard.slice(2),[['shown',B,'false']]);
 p.destroy();assert.deepEqual(heard.slice(3),[['hidden',B,'true']]);
});
test('keys and scrolling in the slot reach its controls and never the player',t=>{
 const h=setup(t);h.JE.initializePauseScreen();const p=h.JE.pauseScreenInstance;
 const player=[],own=[],pressed=[];
 h.document.addEventListener('keydown',e=>player.push(e.code));h.document.addEventListener('wheel',()=>player.push('wheel'));
 h.window.addEventListener('pointerdown',e=>pressed.push(e.target.id),true);
 const press=(target,code)=>{const e=new h.window.KeyboardEvent('keydown',{code,key:code,bubbles:true,composed:true,cancelable:true});target.dispatchEvent(e);return e.defaultPrevented;};
 p.showOverlay();const slot=p.overlayExtensions;
 slot.innerHTML='<button id="b"><b>More</b></button><div id="r" role="button" tabindex="0"></div><input id="i"><p>Text</p><div id="host"></div>';
 const shadow=slot.querySelector('#host').attachShadow({mode:'open'});shadow.innerHTML='<button></button>';
 slot.addEventListener('pointerdown',()=>own.push('pointerdown'));
 for(const id of ['b','r','i'])slot.querySelector('#'+id).addEventListener('keydown',e=>own.push(id+e.code));
 for(const code of ['Space','Enter'])for(const el of [slot.querySelector('b'),slot.querySelector('#r'),slot.querySelector('#i'),shadow.firstChild])assert.equal(press(el,code),false);
 press(slot.querySelector('#i'),'KeyK');slot.querySelector('p').dispatchEvent(new h.window.Event('wheel',{bubbles:true}));
 assert.deepEqual(own,['bSpace','rSpace','iSpace','bEnter','rEnter','iEnter','iKeyK'],'the controls get their keys, and not the press shown to Jellyfin');
 assert.deepEqual(player,[]);
 // Jellyfin's Firefox guard drops a click unless it saw a press on its target first.
 let last=null,clicks=0;h.window.addEventListener('pointerdown',e=>{last=e.target;},true);
 h.document.addEventListener('click',e=>{if(!e.target.contains(last))e.stopPropagation();},true);
 slot.addEventListener('click',()=>clicks++);
 slot.querySelector('#b').click();slot.querySelector('#r').click();shadow.firstChild.dispatchEvent(new h.window.MouseEvent('click',{bubbles:true,composed:true}));
 assert.equal(clicks,3);assert.deepEqual(pressed,['b','r','host']);assert.equal(own.includes('pointerdown'),false);
 press(slot.querySelector('#b'),'KeyF');assert.deepEqual(player,['KeyF'],'other keys on a button stay player shortcuts');
 assert.equal(p.overlay.getAttribute('aria-hidden'),'false');
 assert.equal(press(slot.querySelector('p'),'Space'),true);assert.equal(p.overlay.getAttribute('aria-hidden'),'true');
 h.document.body.append(slot);p.destroy();h.document.body.append(slot);slot.querySelector('#b').click();assert.equal(pressed.length,3,'teardown stops it');
});
