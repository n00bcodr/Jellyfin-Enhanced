import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHarness,deferred} from '../../helpers/harness.mjs';
import {advance,until} from '../../helpers/runtime/clock.mjs';
import {checkPhoneBack,pressEnter} from '../../helpers/window-keys.mjs';
function setup(t,enabled=true){
 let subscriptions=0,releases=0;const handlers=[];const h=createHarness({JE:{session:{onUserChange:(key,fn)=>handlers.push(fn)},currentSettings:{pauseScreenEnabled:enabled,pauseScreenDelaySeconds:0},t:key=>key,helpers:{onBodyMutation:()=>{subscriptions++;return {unsubscribe:()=>releases++};}}}});
 h.window.localStorage.setItem('jellyfin_credentials',JSON.stringify({Servers:[{Id:'wrong',UserId:'other',AccessToken:'wrong'},{Id:'server-a',UserId:'user-a',AccessToken:'test'}]}));
 h.load('core/ui-kit.js');h.load('enhanced/player/now-playing.js');h.load('enhanced/player/pausescreen.js');t.after(()=>h.close());return {...h,switchUser:()=>handlers.forEach(fn=>fn()),counts:()=>({subscriptions,releases})};
}
test('disabled pause screen creates no DOM or observers',t=>{const h=setup(t,false);h.JE.initializePauseScreen();assert.equal(h.JE.pauseScreenInstance,undefined);assert.deepEqual(h.counts(),{subscriptions:0,releases:0});});
test('pause screen has one instance after repeated initialization',t=>{
 const h=setup(t);h.JE.initializePauseScreen();
 h.JE.initializePauseScreen();assert.equal(h.document.querySelectorAll('#pause-screen-overlay').length,1);assert.deepEqual(h.counts(),{subscriptions:1,releases:0});
 h.JE.pauseScreenInstance.destroy();assert.equal(h.document.querySelector('#pause-screen-overlay'),null);assert.deepEqual(h.counts(),{subscriptions:1,releases:1});
});
test('pause overlay restores focus and destroy removes keyboard capture',t=>{
 const h=setup(t);h.document.body.innerHTML='<button id="prior">Prior</button>';h.JE.initializePauseScreen();const p=h.JE.pauseScreenInstance;const prior=h.document.getElementById('prior');prior.focus();p.showOverlay();
 assert.equal(p.overlay.getAttribute('aria-hidden'),'false');assert.equal(h.document.activeElement,p.overlayContent);p.hideOverlay();assert.equal(h.document.activeElement,prior);
 p.showOverlay();p.destroy();p.overlay.setAttribute('aria-hidden','false');const event=new h.window.KeyboardEvent('keydown',{code:'Space',bubbles:true,cancelable:true});h.document.dispatchEvent(event);assert.equal(event.defaultPrevented,false);
});
test('Enter held too long on the pause screen does not press what had the focus before it',t=>{
 const h=setup(t);h.document.body.innerHTML='<button id="prior">Pause</button>';h.JE.initializePauseScreen();const p=h.JE.pauseScreenInstance,prior=h.document.getElementById('prior');let pressed=0;prior.addEventListener('click',()=>pressed++);
 prior.focus();p.showOverlay();pressEnter(h);assert.deepEqual([p.overlay.getAttribute('aria-hidden'),h.document.activeElement],['true',prior]);
 pressEnter(h,true);assert.equal(pressed,0);
});
test('pause metadata renders untrusted rating and overview as text',async t=>{
 const h=setup(t);h.JE.initializePauseScreen();const p=h.JE.pauseScreenInstance;
 const malicious='<img src=x onerror="alert(1)">';p.displayItemInfo({OfficialRating:malicious,Overview:malicious,RunTimeTicks:54000000000});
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
test('on a phone Back closes the pause screen for this pause, and the film stays',async t=>{
 const h=setup(t);h.window.history.replaceState({},'','#/video');h.document.body.insertAdjacentHTML('beforeend','<div class="videoPlayerContainer"></div>');h.JE.initializePauseScreen();const p=h.JE.pauseScreenInstance;
 await checkPhoneBack(h,{open:()=>{p._dismissedThisPause=false;p.showOverlay();},find:()=>p.overlay.getAttribute('aria-hidden')==='false'?p.overlay:null,shut:()=>p.closeButton.click()});assert.equal(p._dismissedThisPause,true);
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
 h.window.ApiClient.ajax=async()=>typeof sessions==='function'?sessions():sessions;
 h.JE.initializePauseScreen();const p=h.JE.pauseScreenInstance;
 p.firstAvailableBlobURL=async()=>null;p.fetchWithRetry=async url=>({Overview:'overview '+(url.includes(A)?'A':url.includes(B)?'B':'?')});
 h.document.body.innerHTML=`<div class="videoOsdBottom"><button class="btnUserRating" data-id="${A}"></button></div><div class="videoPlayerContainer"><video></video></div>`;
 const video=h.document.querySelector('video');let currentSrc=current,paused=false;
 Object.defineProperty(video,'currentSrc',{get:()=>currentSrc});Object.defineProperty(video,'paused',{get:()=>paused});Object.defineProperty(video,'duration',{get:()=>2700});video.play=async()=>{paused=false;};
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
/** A film of 45 minutes, paused at its start at noon; `due` is how the screen says that it ends in so many minutes. */
async function pausedAtNoon(t,speed){
 const x=playing(t),clock={now:new Date(2026,0,1,12).getTime(),drawn:0};x.h.window.Date.now=()=>clock.now;
 x.h.JE.t=(key,params)=>{if(key!=='pausescreen_ends_at')return key;clock.drawn++;return `ends ${params.time}`;};
 x.p.checkForVideoChanges();await flush();x.video.playbackRate=speed;await x.pause();assert.equal(x.overlay(),'false');
 return {...x,clock,shown:()=>x.p.progressMeta.querySelector('.progress-ends-at').textContent,
  due:minutes=>`ends ${new Date(clock.now+minutes*60_000).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'})}`};
}
test('the pause screen says when the film ends at the speed it plays at, also when the speed or the place changes meanwhile',async t=>{
 const x=await pausedAtNoon(t,1.5);assert.equal(x.shown(),x.due(30));
 x.video.playbackRate=0.5;x.video.dispatchEvent(new x.h.window.Event('ratechange'));assert.equal(x.shown(),x.due(90));
 x.video.currentTime=900;x.video.dispatchEvent(new x.h.window.Event('seeked'));assert.equal(x.shown(),x.due(60));
});
test('the end moves on while the pause screen is open, and nothing is drawn any more once it is closed',async t=>{
 const x=await pausedAtNoon(t,1);assert.equal(x.shown(),x.due(45));
 x.clock.now+=600_000;await advance(30_000);assert.equal(x.shown(),x.due(45),'ten minutes later');
 x.video.play();x.video.dispatchEvent(new x.h.window.Event('play'));assert.equal(x.overlay(),'true');
 const {drawn}=x.clock;await advance(600_000);x.video.dispatchEvent(new x.h.window.Event('ratechange'));assert.equal(x.clock.drawn,drawn);
});
test('a film the server does not know yet when the pause begins is asked for once more, and only once',async t=>{
 // The connection broke off: the server made this device's session anew, and hears of the film with the pause itself.
 const film={DeviceId:'device-1',NowPlayingItem:{Id:B,RunTimeTicks:27000000000}};
 for(const [answers,shown] of [[[[],[film]],'false'],[[[],[]],'true']]){let asked=0;
  const x=playing(t,{current:'blob:http://jellyfin.test/1',sessions:()=>answers[asked++]});x.p.checkForVideoChanges();x.p.pauseScreenDelayMs=5000;await x.pause();
  await advance(4000);assert.deepEqual([asked,x.overlay()],[1,'true']);
  await advance(1200);assert.deepEqual([asked,x.overlay()],[2,shown],'with the delay, not after a second one');await advance(6000);assert.equal(asked,2);}
});
test('a late response for the previous item cannot fill the overlay after a source change',async t=>{
 const x=playing(t);const gate=deferred();
 x.p.fetchWithRetry=async url=>{if(url.includes(A)){await gate.promise;return {Overview:'overview A'};}return {Overview:'overview B'};};
 x.p.checkForVideoChanges();await flush();
 x.setSource(src(B));x.video.dispatchEvent(new x.h.window.Event('loadstart'));await x.pause();
 gate.resolve();await flush();
 assert.equal(x.p.currentItemId,B);assert.equal(x.plot(),'overview B');
});
// Upstream 19cfe99a (#1036): ids and the image tag are encoded in the pause screen's image URLs.
test('pause screen image URLs encode the item ids and the image tag, and leave ordinary ids as they are',async t=>{
 const h=setup(t);h.JE.initializePauseScreen();const p=h.JE.pauseScreenInstance;
 const asked=async(item,id)=>{const urls=[];p.toBlobURL=async url=>{urls.push(url.replace(/[?&]maxWidth=\d+$/,''));return null;};await p.showPictures(item,'http://local',id);return kind=>urls.filter(url=>url.includes(`/Images/${kind}`));};
 const odd=await asked({ImageTags:{Logo:'tag&x=1'},ParentId:'par/ent?x',SeriesId:'ser#ies',ParentBackdropItemId:'ser#ies',ParentBackdropImageTags:['b&1']},'it/em');
 assert.deepEqual(odd('Logo'),['http://local/Items/it%2Fem/Images/Logo?tag=tag%26x%3D1']);
 assert.deepEqual(odd('Disc'),['http://local/Items/par%2Fent%3Fx/Images/Disc','http://local/Items/ser%23ies/Images/Disc'],'nothing says whether a season or series has a disc');
 assert.deepEqual(odd('Backdrop'),['http://local/Items/ser%23ies/Images/Backdrop?tag=b%261']);
 const plain=await asked({ImageTags:{Logo:'0123abcd',Disc:'d'},BackdropImageTags:['b','c'],SeriesId:'f137a2dd21bbc1b99aa5c0f6bf02a805'},'0ff8461bed0a2658ec63487586efdbd3');
 assert.deepEqual(['Logo','Disc','Backdrop'].map(plain),[['http://local/Items/0ff8461bed0a2658ec63487586efdbd3/Images/Logo?tag=0123abcd'],['http://local/Items/0ff8461bed0a2658ec63487586efdbd3/Images/Disc?tag=d'],['http://local/Items/0ff8461bed0a2658ec63487586efdbd3/Images/Backdrop?tag=b']]);
 const none=await asked({ImageTags:{},BackdropImageTags:[],ParentLogoItemId:'f137a2dd21bbc1b99aa5c0f6bf02a805',ParentLogoImageTag:'l'},'0ff8461bed0a2658ec63487586efdbd3');
 assert.deepEqual([none('Logo'),none('Backdrop'),none('Disc')],[['http://local/Items/f137a2dd21bbc1b99aa5c0f6bf02a805/Images/Logo?tag=l'],[],[]],'a title that says it has no picture is not asked for one');
});

// jellyfin-web starts a playback in this order: the <video> is created while the details route is still current,
// then the route changes to the player. That navigation resets the player lifetimes (features/player/lifetime.ts).
// `requests` is what reaches the network: the item, then the pictures it says it has.
function starting(t){
 const x=playing(t);const requests=[];const P='c'.repeat(32),S='d'.repeat(32);
 x.h.JE.isVideoPage=()=>x.h.window.location.hash.startsWith('#/video');
 delete x.p.fetchWithRetry;delete x.p.firstAvailableBlobURL;
 x.h.window.fetch=async(url,options={})=>{
  const path=new URL(url).pathname;requests.push(`${options.method||'GET'} ${path}`);
  if(path.includes('/Images/'))return new Response(null,{status:404});
  return new Response(JSON.stringify({Id:A,Overview:'overview A',ParentId:P,SeriesId:S,ParentLogoItemId:S,ParentLogoImageTag:'l',ParentBackdropItemId:S,ParentBackdropImageTags:['b']}),{status:200,headers:{'Content-Type':'application/json'}});
 };
 const navigate=async hash=>{x.h.window.location.hash=hash;await flush();};
 return {...x,requests,navigate,item:`GET /Items/${A}`,pictures:()=>requests.filter(r=>r.includes('/Images/'))};
}
test('starting a playback requests the item and each picture once, although the route changes after the video appears',async t=>{
 const x=starting(t);
 x.p.checkForVideoChanges();await flush();
 assert.deepEqual(x.requests.filter(r=>r===x.item),[x.item]);
 const S='d'.repeat(32),asked=x.pictures();
 assert.deepEqual(asked.toSorted(),[`GET /Items/${'c'.repeat(32)}/Images/Disc`,`GET /Items/${S}/Images/Backdrop`,`GET /Items/${S}/Images/Disc`,`GET /Items/${S}/Images/Logo`],'no picture is asked for twice, and none the title says it has not');
 await x.navigate('#/video');
 x.p.checkForVideoChanges();await flush();
 assert.equal(x.p.currentVideo,x.video);assert.equal(x.p.readyItemId,A);
 assert.deepEqual(x.requests.filter(r=>r===x.item),[x.item],'the item is requested once per playback start');
 assert.deepEqual(x.pictures(),asked,'no picture is asked for a second time');
 await x.pause();
 assert.equal(x.overlay(),'false');assert.equal(x.plot(),'overview A');
});
test('leaving the player route drops the playback at once, while its video is still in the page',async t=>{
 const x=starting(t);
 await x.navigate('#/video');x.p.checkForVideoChanges();await flush();
 assert.equal(x.p.currentVideo,x.video);assert.equal(x.plot(),'overview A');
 await x.navigate('#/home');
 assert.equal(x.video.isConnected,true);
 assert.equal(x.p.currentVideo,null);assert.equal(x.p.currentItemId,null);assert.equal(x.plot(),'');assert.equal(x.overlay(),'true');
});
test('the pause screen asks for artwork no wider than the screen and keeps only the newest images',async t=>{
 const x=playing(t);delete x.p.firstAvailableBlobURL;
 Object.defineProperty(x.h.window.screen,'width',{configurable:true,get:()=>1280});
 Object.defineProperty(x.h.window,'devicePixelRatio',{configurable:true,get:()=>1.5});
 const gets=[],revoked=new Set();let made=0;
 x.h.window.URL.createObjectURL=()=>`blob:${++made}`;x.h.window.URL.revokeObjectURL=url=>revoked.add(url);
 x.h.window.fetch=async url=>{gets.push(url);return new Response('image',{status:200});};
 for(const id of ['1','2','3','4'].map(n=>n.repeat(32)))await x.p.showPictures({ImageTags:{Logo:'tag',Disc:'tag'},BackdropImageTags:['tag']},'http://jellyfin.test',id);
 assert.equal(gets.length,12,'a logo, a disc and a backdrop for each of four titles');
 for(const url of gets)assert.equal(new URL(url).searchParams.get('maxWidth'),'1920',url);
 const live=Array.from({length:made},(_,i)=>`blob:${i+1}`).filter(url=>!revoked.has(url));
 assert.ok(live.length<=6,`${live.length} images kept`);
 const shown=[x.p.overlayLogo.getAttribute('src'),x.p.overlayDisc.getAttribute('src'),/url\("(.*)"\)/.exec(x.p.overlayBackdrop.style.backgroundImage)?.[1]];
 assert.deepEqual(shown.filter(url=>live.includes(url)).length,3,'what the overlay shows is never released');
});

// Upstream 9d1d5e8f (#1068): the subtitle sync dialog handles its own keys.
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

for(const [name,open] of [
 // The bookmark dialog keeps its keys from the page, so typing in it is not even seen as interaction.
 ['the bookmark dialog',h=>{const w=h.document.createElement('div');w.className='je-bm-player-modal-overlay';w.innerHTML='<div class="je-bm-player-modal-container"><input></div>';w.addEventListener('keydown',e=>e.stopPropagation());return w;}],
 ["Jellyfin's subtitle menu",h=>{const w=h.document.createElement('div');w.className='dialogContainer';w.innerHTML='<div class="focuscontainer dialog actionSheet opened"><input></div>';return w;}],
 ['the Enhanced panel',h=>{const w=h.document.createElement('div');w.id='jellyfin-enhanced-panel';w.innerHTML='<input>';return w;}],
])test(`a paused film leaves the focus and the keys in ${name}, and shows the pause screen a full delay after it closes`,async t=>{
 const x=playing(t);const {h,p}=x;p.pauseScreenDelayMs=150;p.checkForVideoChanges();await flush();
 const left=h.document.createElement('div');left.className='dialogContainer hide';left.innerHTML='<div class="dialog"></div>';h.document.body.append(left);
 await x.pause();const win=open(h);h.document.body.append(win);const input=win.querySelector('input');input.focus();
 await flush(900);assert.equal(x.overlay(),'true');assert.equal(h.document.activeElement,input);
 const space=new h.window.KeyboardEvent('keydown',{code:'Space',key:' ',bubbles:true,cancelable:true});input.dispatchEvent(space);assert.equal(space.defaultPrevented,false);
 win.remove();assert.equal(x.overlay(),'true');await flush(900);assert.equal(x.overlay(),'false','a window left hidden in the page does not count');
 p.destroy();
});
test('playing again does not take the focus back to where it was when an earlier pause screen showed',async t=>{
 const x=playing(t);const {h,p}=x;h.document.body.insertAdjacentHTML('beforeend','<button id="first"></button><input id="later">');
 const first=h.document.getElementById('first'),later=h.document.getElementById('later');
 p.checkForVideoChanges();await flush();first.focus();await x.pause();assert.equal(x.overlay(),'false');
 const play=()=>x.video.dispatchEvent(new h.window.Event('play'));
 play();assert.equal(h.document.activeElement,first,'the overlay gives the focus back when it closes');
 later.focus();play();assert.equal(h.document.activeElement,later);
});
test('another user signing in gets their own pause screen setting and delay',t=>{
 const h=setup(t);h.JE.initializePauseScreen();assert.equal(h.JE.pauseScreenInstance.pauseScreenDelayMs,0);
 h.switchUser();h.JE.currentSettings={pauseScreenEnabled:true,pauseScreenDelaySeconds:20};h.JE.initializePauseScreen();
 assert.equal(h.JE.pauseScreenInstance.pauseScreenDelayMs,20000);assert.equal(h.document.querySelectorAll('#pause-screen-overlay').length,1);
 h.switchUser();h.JE.currentSettings={pauseScreenEnabled:false};h.JE.initializePauseScreen();
 assert.equal(h.document.querySelector('#pause-screen-overlay'),null);
});
test('an item that cannot be loaded is asked for once per pause and the pause screen says so',async t=>{
 const x=playing(t);const {h,p}=x;delete p.fetchWithRetry;h.allowConsoleError(/Error fetching item info/);
 const calls=[];let status=503;
 h.window.fetch=async url=>{calls.push(new URL(url).pathname);return status===200?new Response(JSON.stringify({Id:A,Overview:'overview A'}),{status}):new Response('',{status});};
 p.checkForVideoChanges();await flush();p.pauseScreenDelayMs=1000;calls.length=0;
 await x.pause();await flush(60000);
 assert.equal(calls.length,3,'one request and its two retries');
 assert.equal(x.overlay(),'false');assert.equal(x.plot(),'pausescreen_fetch_error');
 x.video.dispatchEvent(new h.window.Event('play'));status=404;calls.length=0;
 await x.pause();await flush(60000);
 assert.equal(calls.length,1,'a refusal is not asked again');
 x.video.dispatchEvent(new h.window.Event('play'));status=200;await x.pause();await flush(5000);
 assert.equal(x.plot(),'overview A','the next pause tries again');assert.equal(x.overlay(),'false');
});
test('a clock set back while paused does not hold the pause screen back',async t=>{
 const x=playing(t);const {h,p}=x;p.pauseScreenDelayMs=5000;p.checkForVideoChanges();await flush();await x.pause();
 const now=h.window.Date.now.bind(h.window.Date);h.window.Date.now=()=>now()-3600000;
 await flush(6000);assert.equal(x.overlay(),'false');
});
test('a picture that stops coming after its headers does not keep the others from the pause screen',async t=>{
 const x=playing(t);const {h,p}=x;delete p.firstAvailableBlobURL;h.window.URL.createObjectURL=()=>'blob:made';
 p.fetchWithRetry=async()=>({ImageTags:{Logo:'tag'},BackdropImageTags:['tag'],Overview:'plot'});
 let stalled=false;
 h.window.fetch=async(url,{signal})=>({ok:true,blob:()=>!url.includes('/Logo')?Promise.resolve({}):new Promise((_,reject)=>{stalled=true;signal.addEventListener('abort',()=>reject(signal.reason));})});
 p.checkForVideoChanges();await until(()=>stalled,'the logo has its headers');await flush();
 assert.match(p.overlayBackdrop.style.backgroundImage,/blob:made/,'each picture is shown when it is there');
 await x.pause();assert.equal(x.overlay(),'false','the pause screen does not wait for its pictures');assert.equal(x.plot(),'plot');
});

// Upstream waited half a second for a long press, which speeds up a playing video only: on a paused one there is none.
test('a click or a tap on the pause screen plays on at once, and the second press of a double click reaches nothing behind it',async t=>{
 const x=playing(t);const {h,p,video}=x;let plays=0;video.play=async()=>{plays++;};p.checkForVideoChanges();await flush();await x.pause();
 assert.equal(x.overlay(),'false');
 const fire=(target,type,Kind=h.window.MouseEvent)=>target.dispatchEvent(new Kind(type,{bubbles:true,cancelable:true}));
 // Jellyfin's player pauses on the one and switches fullscreen on the other.
 const behind=[];for(const type of ['pointerdown','click','dblclick'])h.document.querySelector('.videoPlayerContainer').addEventListener(type,()=>behind.push(type));
 const press=(target,...types)=>types.forEach(type=>fire(target,type));
 fire(p.overlayContent,'touchstart',h.window.Event);assert.deepEqual([plays,x.overlay()],[0,'false'],'a finger that only touches may still scroll the text');
 fire(p.overlayContent,'click');
 assert.deepEqual([plays,x.overlay()],[1,'true'],'in the same task as the click');
 await advance(400);press(video,'pointerdown');await advance(200);press(video,'click','dblclick');
 assert.deepEqual([plays,behind],[1,[]],'one double click plays once');
 press(video,'pointerdown','click');assert.deepEqual(behind,['pointerdown','click'],'the next press is the player\'s');
 // Two presses the browser does not count as a double click (another place, or a drag): what a key or a script clicks next is its own.
 for(const next of ['key','script']){
  await x.pause();fire(p.overlayContent,'click');press(video,'pointerdown','click');await advance(1);behind.length=0;
  if(next==='key')h.document.body.dispatchEvent(new h.window.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
  press(video,'click');assert.deepEqual(behind,['click'],next);await advance(600);
 }
 await x.pause();fire(p.closeButton,'click');behind.length=0;press(video,'pointerdown','click','dblclick');assert.deepEqual(behind,[],'the cross too');await advance(600);
 await x.pause();fire(p.overlayContent,'click');await advance(200);press(video,'pointerdown');await advance(900);press(video,'pointerup','click','dblclick');
 assert.deepEqual(behind,[],'a second press that is held for long');await advance(600);
 await x.pause();fire(p.overlayContent,'click');press(video,'pointerdown','click');await advance(1);press(video,'dblclick');
 assert.deepEqual(behind,[],'a double click that comes a task after its click');await advance(600);
 await x.pause();fire(p.overlayContent,'click');await advance(600);
 behind.length=0;press(video,'pointerdown','click','pointerdown','click','dblclick');
 assert.deepEqual(behind,['pointerdown','click','pointerdown','click','dblclick'],'a double click of its own, later, is the player\'s');
});
test('a click on the text of the pause screen leaves it open',async t=>{
 const x=playing(t);let plays=0;x.video.play=async()=>{plays++;};x.p.checkForVideoChanges();await flush();await x.pause();
 x.p.overlayPlot.dispatchEvent(new x.h.window.MouseEvent('click',{bubbles:true}));assert.deepEqual([plays,x.overlay()],[0,'false']);
});
test('dragging the text of the pause screen with a finger scrolls it and does not play on',async t=>{
 const x=playing(t);let plays=0;x.video.play=async()=>{plays++;};x.p.checkForVideoChanges();await flush();await x.pause();
 for(const type of ['touchstart','touchmove','touchend'])x.p.overlayContent.dispatchEvent(new x.h.window.Event(type,{bubbles:true}));
 await advance(2000);assert.deepEqual([plays,x.overlay()],[0,'false']);
});
test('the pause screen asks with the session of whoever is signed in, also of one who is not to be remembered',async t=>{
 const x=playing(t);const {h,p}=x;delete p.fetchWithRetry;p.destroy();h.window.localStorage.clear(); // jellyfin-web stores no token without "Remember me"
 let token='first';h.window.ApiClient.accessToken=()=>token;const asked=[];
 h.window.fetch=async(url,{headers})=>{asked.push(headers.Authorization);return new Response(JSON.stringify({Id:A,Overview:'overview A'}),{status:200});};
 h.JE.initializePauseScreen();h.JE.pauseScreenInstance.checkForVideoChanges();await flush();
 assert.equal(h.JE.pauseScreenInstance.overlayPlot.textContent,'overview A');
 h.switchUser();token='second';h.JE.pauseScreenInstance.checkForVideoChanges();await flush();
 assert.deepEqual(asked,['MediaBrowser Token="first"','MediaBrowser Token="second"']);
});
test('a picture that did not come in time is asked for again at the next pause',async t=>{
 const x=playing(t);const {h,p}=x;delete p.firstAvailableBlobURL;h.window.URL.createObjectURL=()=>'blob:made';
 p.fetchWithRetry=async()=>({ImageTags:{Logo:'tag'},BackdropImageTags:['tag'],ParentId:B});
 const asked=[];let answer={Logo:503,Disc:404,Backdrop:200};
 h.window.fetch=async url=>{const kind=/Images\/(\w+)/.exec(url)[1];asked.push(kind);return new Response('image',{status:answer[kind]});};
 p.checkForVideoChanges();await flush();assert.deepEqual(asked.splice(0).toSorted(),['Backdrop','Disc','Logo']);assert.equal(p.overlayLogo.hasAttribute('src'),false);
 answer={...answer,Logo:200};await x.pause();
 assert.ok(asked.includes('Logo'));assert.ok(!asked.includes('Backdrop'),'kept');assert.match(p.overlayLogo.src,/blob:made/);
 asked.length=0;x.video.dispatchEvent(new h.window.Event('play'));await x.pause();assert.deepEqual(asked,[],'nothing is missing any more');
});

// docs/enhanced/enhanced-settings.md: "× dismisses the overlay for the rest of that pause without resuming".
const onCross=init=>({h,p})=>{p.closeButton.focus();p.closeButton.dispatchEvent(new h.window.KeyboardEvent('keydown',{bubbles:true,cancelable:true,...init}));};
for(const [way,close,tv] of [
 ['a click on the cross',({h,p})=>{p.closeButton.dispatchEvent(new h.window.Event('mousedown',{bubbles:true}));p.closeButton.click();}],
 ['Enter on the cross',onCross({key:'Enter',code:'Enter',keyCode:13})],
 ['the space bar on the cross',onCross({key:' ',code:'Space',keyCode:32})],
 ['OK on the cross, on a TV',onCross({key:'Enter',code:'Enter',keyCode:13}),true],
 ['the space bar on the cross, on a TV',onCross({key:' ',code:'Space',keyCode:32}),true],
 ["a remote's Back",({h})=>h.document.body.dispatchEvent(new h.window.KeyboardEvent('keydown',{key:'Escape',keyCode:27,bubbles:true,cancelable:true})),true],
])test(`${way} closes the pause screen for the rest of this pause, and the film stays paused`,async t=>{
 const x=starting(t);const {h,p,video}=x;let plays=0;video.play=async()=>{plays++;};h.document.body.append(p.overlay);if(tv)h.document.documentElement.classList.add('layout-tv');
 await x.navigate('#/video');p.checkForVideoChanges();await flush();await x.pause();await advance(1000);assert.equal(x.overlay(),'false');
 h.document.body.dispatchEvent(new h.window.Event('wheel',{bubbles:true})); // a pointer that moved, the Tab that led to the cross: the delay counts from there
 close(x);assert.deepEqual([x.overlay(),plays],['true',0]);
 await advance(5000);assert.deepEqual([x.overlay(),plays],['true',0],'it stays away');
 video.dispatchEvent(new h.window.Event('play'));await x.pause();await advance(1000);assert.equal(x.overlay(),'false','the next pause has one again');
});
test('the cross of the pause screen has a name, in the language of now',async t=>{
 const h=setup(t);let language='en';h.JE.t=key=>`${key} ${language}`;h.JE.initializePauseScreen();const p=h.JE.pauseScreenInstance,name=()=>p.closeButton.getAttribute('aria-label');
 language='de';p.showOverlay();assert.equal(name(),'awards_close de');
 language='fr';p.sayAgain();assert.equal(name(),'awards_close fr','it was open meanwhile');
});

// Every Enter there is: with a code of its own, with none, and with the number only.
for(const [device,init] of [
 ['the numeric keypad',{key:'Enter',code:'NumpadEnter',keyCode:13}],
 ['a remote or an on-screen keyboard that sends no code',{key:'Enter',code:'',keyCode:13}],
 ["a gamepad, as Jellyfin's gamepadtokey.js passes its A on",{key:'GamepadA',keyCode:13}],
])test(`Enter of ${device} plays on from the pause screen, closes it on the cross, and is left to a button of another plugin`,t=>{
 const h=setup(t);h.JE.initializePauseScreen();const p=h.JE.pauseScreenInstance,player=[];let plays=0;p.currentVideo={paused:true,play:async()=>{plays++;}};
 h.document.addEventListener('keydown',e=>player.push(e.key));
 const press=target=>{target.focus();const e=new h.window.KeyboardEvent('keydown',{bubbles:true,cancelable:true,...init});target.dispatchEvent(e);return [e.defaultPrevented,p.overlay.getAttribute('aria-hidden'),plays];};
 p.showOverlay();const button=h.document.createElement('button');h.document.getElementById('pause-screen-extensions').append(button);
 assert.deepEqual(press(button),[false,'false',0],'the button gets its click');
 assert.deepEqual(press(p.closeButton),[true,'true',0]);p.showOverlay();
 assert.deepEqual(press(p.overlayContent),[true,'true',1]);
 assert.deepEqual(player,[],'the player behind hears of none');
});

// Upstream 6145c47cc (#1189): the slot and the two events for other plugins, as docs/advanced/pause-screen-extensions.md promises them.
const slotOf=h=>h.document.getElementById('pause-screen-extensions');
/** A film that plays, and what a plugin is told: the event, the item, whether the pause screen shows, and how much is in the slot. */
async function heard(t){
 const x=starting(t);const {h,p,video}=x,told=[];h.document.body.append(p.overlay);
 for(const name of ['shown','hidden'])h.document.addEventListener(`je:pause-screen-${name}`,e=>{
  assert.equal(e.detail.container,slotOf(h));told.push([name,e.detail.itemId,p.overlay.getAttribute('aria-hidden')==='false',e.detail.container.childNodes.length].join(' '));
 });
 await x.navigate('#/video');p.checkForVideoChanges();await flush();assert.deepEqual(told,[],'a film that begins closes nothing');
 const open=async()=>{await x.pause();await advance(1000);assert.equal(x.overlay(),'false');};
 return {...x,told,open,play:()=>video.dispatchEvent(new h.window.Event('play')),change:id=>{x.setSource(src(id));video.dispatchEvent(new h.window.Event('loadstart'));}};
}
const keydown=(h,init)=>new h.window.KeyboardEvent('keydown',{bubbles:true,composed:true,cancelable:true,...init});
for(const [way,close] of [
 ['playing on',x=>x.play()],
 ['the cross',({p})=>p.closeButton.click()],
 ['a click on the background',({p})=>p.overlayContent.click()],
 ['the space bar',({h})=>h.document.body.dispatchEvent(keydown(h,{code:'Space',key:' '}))],
 ["a remote's Back",({h})=>{h.document.documentElement.classList.add('layout-tv');h.document.body.dispatchEvent(keydown(h,{key:'Escape'}));}],
 ['the next title',x=>x.change(B)],
 ['the player closing',({h,p})=>{h.document.querySelector('.videoPlayerContainer').remove();p.checkForVideoChanges();}],
 ['another page',({navigate})=>navigate('#/home')],
 ['signing out',({h})=>h.switchUser()],
 ['the setting switched off',({h})=>{h.JE.currentSettings.pauseScreenEnabled=false;h.JE.initializePauseScreen();}],
])test(`other plugins hear once that the pause screen opened and once that it closed: ${way}`,async t=>{
 const x=await heard(t);await x.open();assert.deepEqual(x.told,[`shown ${A} true 0`]);
 // Whoever touches something starts the delay again, and the pause screen is there already: a control of a section keeps the focus.
 const button=x.h.document.createElement('button');slotOf(x.h).append(button);button.focus();
 x.h.document.body.dispatchEvent(new x.h.window.Event('wheel',{bubbles:true}));await advance(1000);
 assert.equal(x.told.length,1);assert.equal(x.h.document.activeElement,button);
 await close(x);await advance(1000);x.p.hideOverlay();
 assert.equal(x.overlay(),'true');assert.deepEqual(x.told.slice(1),[`hidden ${A} false 1`],'the title it was open for, the section still there');
});
test('the slot is empty at each opening, whatever the title before left in it',async t=>{
 const x=await heard(t);const {h}=x,section=()=>h.document.createElement('section');
 await x.open();const slot=slotOf(h);slot.append(section(),section());x.play();slot.append(section(),'late');
 await x.open();slot.append(section());x.change(B);await x.open();
 assert.deepEqual(x.told,[`shown ${A} true 0`,`hidden ${A} false 2`,`shown ${A} true 0`,`hidden ${A} false 1`,`shown ${B} true 0`]);
 assert.equal(slotOf(h),slot,'a plugin may keep the element');assert.equal(slot.parentNode,x.p.overlay);
});
test('a pause screen that turns out to describe another title says so to other plugins',async t=>{
 let id=A;const x=playing(t,{current:'blob:http://jellyfin.test/1',sessions:()=>[{DeviceId:'device-1',NowPlayingItem:{Id:id,RunTimeTicks:27000000000}}]}),told=[];x.h.document.body.append(x.p.overlay);
 for(const name of ['shown','hidden'])x.h.document.addEventListener(`je:pause-screen-${name}`,e=>told.push(`${name} ${e.detail.itemId} ${e.detail.container.textContent}`));
 x.p.checkForVideoChanges();await x.pause();slotOf(x.h).append('A');
 x.p.sayAgain();await flush();assert.deepEqual(told,[`shown ${A} `],'another language is no other title');assert.equal(slotOf(x.h).textContent,'A');
 id=B;x.p.sayAgain();await flush();assert.deepEqual(told.slice(1),[`hidden ${A} A`,`shown ${B} `]);assert.equal(x.plot(),'overview B');
});
test("another plugin's error, or a slot it took away, breaks neither the pause screen nor what the others hear",async t=>{
 const x=starting(t);const {h,p}=x,told=[],inPlace=[];h.document.body.append(p.overlay);let plays=0;x.video.play=async()=>{plays++;};
 h.document.addEventListener('je:pause-screen-shown',e=>inPlace.push(e.detail.container.parentNode===p.overlay));
 for(const name of ['shown','hidden'])h.document.addEventListener(`je:pause-screen-${name}`,e=>{e.detail.container.remove();throw new Error(`plugin ${name}`);});
 for(const name of ['shown','hidden'])h.document.addEventListener(`je:pause-screen-${name}`,()=>told.push(name));
 await x.navigate('#/video');p.checkForVideoChanges();await flush();
 for(const round of [1,2]){
  await x.pause();await advance(1000);assert.equal(x.overlay(),'false');assert.equal(h.document.activeElement,p.overlayContent);assert.equal(x.plot(),'overview A');
  p.overlayContent.click();assert.equal(x.overlay(),'true');assert.equal(plays,round);assert.equal(h.document.documentElement.classList.contains('pause-screen-active'),false);
 }
 assert.deepEqual(told,['shown','hidden','shown','hidden']);assert.deepEqual(inPlace,[true,true],'each opening has a slot');
 assert.deepEqual([...new Set(h.errors.splice(0).map(error=>/plugin \w+/.exec(String(error.stack??error))?.[0]))],['plugin shown','plugin hidden'],'the browser reports them');
});
test('a plugin that closes the pause screen as it opens leaves the others with the right order',async t=>{
 const x=starting(t);const {h,p}=x,told=[];h.document.body.append(p.overlay);
 h.document.addEventListener('je:pause-screen-shown',()=>p.closeButton.click());
 for(const name of ['shown','hidden'])h.document.addEventListener(`je:pause-screen-${name}`,()=>told.push(name));
 await x.navigate('#/video');p.checkForVideoChanges();await flush();await x.pause();await advance(1000);
 assert.equal(x.overlay(),'true');assert.deepEqual(told,['shown','hidden']);
});
test('keys and scrolling in the slot reach its controls and never the player',t=>{
 const h=setup(t);h.JE.initializePauseScreen();const p=h.JE.pauseScreenInstance,player=[],own=[],pressed=[];
 h.document.addEventListener('keydown',e=>player.push(e.code));h.document.addEventListener('wheel',()=>player.push('wheel'));
 h.window.addEventListener('pointerdown',e=>pressed.push(e.target.id),true);
 const press=(target,code)=>{const event=keydown(h,{code,key:code});target.dispatchEvent(event);return event.defaultPrevented;};
 p.showOverlay();const slot=slotOf(h),at=id=>slot.querySelector(`#${id}`);
 slot.innerHTML='<button id="b"><b>More</b></button><div id="r" role="button" tabindex="0"></div><input id="i"><select id="s"></select><div id="e" contenteditable></div><a id="a" href="#x">x</a><p>Text</p><div id="host"></div>';
 const shadow=at('host').attachShadow({mode:'open'});shadow.innerHTML='<button></button>';
 const controls=[slot.querySelector('b'),...['r','i','s','e','a'].map(at),shadow.firstChild];
 slot.addEventListener('pointerdown',()=>own.push('press'));for(const id of ['b','r','i'])at(id).addEventListener('keydown',e=>own.push(id+e.code));
 for(const code of ['Space','Enter'])for(const control of controls)assert.equal(press(control,code),false,`${code} on ${control.outerHTML}`);
 for(const id of ['i','s','e'])press(at(id),'KeyK');slot.querySelector('p').dispatchEvent(new h.window.Event('wheel',{bubbles:true}));
 assert.deepEqual(own,['bSpace','rSpace','iSpace','bEnter','rEnter','iEnter','iKeyK']);assert.deepEqual(player,[]);
 // In Firefox, Jellyfin's player drops a click unless it saw a press on its target first; a key, a label and a form make none.
 let last=null,clicks=0;h.window.addEventListener('pointerdown',e=>{last=e.target;},true);
 h.document.addEventListener('click',e=>{if(!e.target.contains(last))e.stopPropagation();},true);slot.addEventListener('click',()=>clicks++);
 at('b').click();at('r').click();shadow.firstChild.dispatchEvent(new h.window.MouseEvent('click',{bubbles:true,composed:true}));
 assert.equal(clicks,3);assert.deepEqual(pressed,['b','r','host']);assert.equal(own.includes('press'),false,'a section never gets that press');
 press(at('b'),'KeyF');assert.deepEqual(player,['KeyF'],'other keys on a button stay shortcuts of the player');
 assert.equal(p.overlay.getAttribute('aria-hidden'),'false');
 assert.equal(press(slot.querySelector('p'),'Space'),true,'on anything else Space plays on');assert.equal(p.overlay.getAttribute('aria-hidden'),'true');
 p.destroy();h.document.body.append(slot);at('b').click();assert.equal(pressed.length,3,'nothing is left behind');
});
test('the documented example shows its section, and an answer that comes too late under no other title',async t=>{
 const page=readFileSync(new URL('../../../../docs/advanced/pause-screen-extensions.md',import.meta.url),'utf8');
 const x=await heard(t);const {h}=x,answers=[];h.window.loadSomething=id=>new Promise(resolve=>answers.push(()=>resolve(`about ${id[0]} <b>`)));
 h.window.eval(/^```js\r?\n([\s\S]*?)^```/m.exec(page)[1]);
 await x.open();x.change(B);await x.open();answers.shift()();await flush();assert.equal(slotOf(h).textContent,'','the answer for the title before');
 answers.shift()();await flush();assert.equal(slotOf(h).innerHTML,'<section>about b &lt;b&gt;</section>');
});
