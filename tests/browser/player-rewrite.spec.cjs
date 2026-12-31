const { test, expect } = require('@playwright/test');
const { openPage, runScripts, sharedRuntime } = require('./helpers/shared-page.cjs'); // canopy K1: ui-kit.js publishes featureContext in production; these fixtures load features without it
async function setup(page, files) {
 await openPage(page,'<div class="videoPlayerContainer"><video></video></div>');
 await page.evaluate(() => {
  window.navigateCallbacks=[];
  window.JellyfinEnhanced={currentSettings:{},state:{},internals:{},t:k=>k,toast(){},escapeHtml:String,isVideoPage:()=>true,icon:()=>'',IconName:{PLAY:'play',FAST_FORWARD:'fast'},icons:{wrapEmoji:x=>x},
   core:{navigation:{onNavigate(fn){window.navigateCallbacks.push(fn);return ()=>{};}}},
   helpers:{onBodyMutation(_name,callback){const observer=new MutationObserver(callback);observer.observe(document.body,{childList:true,subtree:true});return {unsubscribe:()=>observer.disconnect()};}}};
  window.ApiClient={getCurrentUserId:()=> 'user',deviceId:()=> 'device',getUrl:x=>x};
 });
 await runScripts(page,[...sharedRuntime(),...files.map(file=>`enhanced/player/${file}.js`)]);
}
// The least size on a narrow window is covered by features-subtitles.test.mjs.
test('player subtitle styles apply to replacement cues and restore native style on navigation',{ tag: '@desktop-only' },async({page})=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await setup(page,['subtitles']);
 await page.evaluate(()=>{
  const JE=window.JellyfinEnhanced;JE.applySubtitleStyles('#ffff00','#00000080',2,'monospace','none');
  const container=document.createElement('div');container.className='videoSubtitles';container.innerHTML='<div class="videoSubtitlesInner" style="color: red">First</div><div class="videoSecondarySubtitlesInner">Second</div>';document.body.append(container);
 });
 await expect(page.locator('.videoSubtitlesInner')).toHaveCSS('color','rgb(255, 255, 0)');
 await expect(page.locator('.videoSecondarySubtitlesInner')).toHaveCSS('color','rgb(255, 255, 0)');
 await page.evaluate(()=>window.navigateCallbacks.forEach(fn=>fn()));
 await expect(page.locator('.videoSubtitlesInner')).toHaveAttribute('style','color: red');expect(errors).toEqual([]);
});
// The pause screen's own rules for narrow windows, by width: a phone project would lay this page out 980px wide.
test('the pause screen keeps each of its times on one line on an upright phone',{ tag: '@desktop-only' },async({page})=>{
 await setup(page,['now-playing','pausescreen']);await page.setViewportSize({width:390,height:844});
 const lines=()=>page.locator('#pause-screen-progress-meta > span').evaluateAll(spans=>spans.map(span=>{const range=document.createRange();range.selectNodeContents(span);return new Set([...range.getClientRects()].map(r=>Math.round(r.top))).size;}));
 await page.evaluate(()=>{
  const video=document.querySelector('video');Object.defineProperties(video,{duration:{value:4888},currentTime:{value:1502},paused:{value:true}});
  const JE=window.JellyfinEnhanced;JE.currentSettings.pauseScreenEnabled=true;JE.t=(key,params)=>key==='pausescreen_ends_at'?`Ends at ${params.time}`:key==='pausescreen_watched_percent'?`${params.percent}% watched`:key;
  localStorage.setItem('jellyfin_credentials',JSON.stringify({Servers:[{Id:'server',UserId:'user',AccessToken:'test'}]}));
  JE.initializePauseScreen();JE.pauseScreenInstance.showOverlay();JE.pauseScreenInstance.updateProgressStatic();
 });
 await expect(page.locator('.progress-time')).toHaveText('25:02 / 1:21:28');
 expect(await lines()).toEqual([1,1,1]);
 const box=await page.locator('#pause-screen-progress-meta').evaluate(e=>({right:Math.max(...[...e.children].map(c=>c.getBoundingClientRect().right)),bottom:e.getBoundingClientRect().bottom}));
 expect(box.right).toBeLessThanOrEqual(390);expect(box.bottom).toBeLessThanOrEqual(844);
});
// Upstream 6145c47cc (#1189): what other plugins put into the slot stands where the disc is, and an empty slot changes nothing.
for(const [width,height,shown] of [[1920,1080,true],[1280,720,true],[844,390,true],[667,375,true],[390,844,false]])test(`a section of another plugin covers nothing of the pause screen at ${width}x${height}`,{ tag: '@desktop-only' },async({page})=>{
 await setup(page,['now-playing','pausescreen']);await page.setViewportSize({width,height});
 const seen=await page.evaluate(async()=>{
  const JE=window.JellyfinEnhanced;JE.currentSettings.pauseScreenEnabled=true;JE.initializePauseScreen();const p=JE.pauseScreenInstance;
  const picture=(w,h)=>`data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"/>`)}`;
  p.overlayLogo.src=picture(900,400);p.overlayDisc.src=picture(600,600);await Promise.all([p.overlayLogo.decode(),p.overlayDisc.decode()]);
  p.displayItemInfo({ProductionYear:2003,OfficialRating:'PG-13',RunTimeTicks:54000000000,Overview:'A long plot. '.repeat(80)});
  p.showOverlay();p.overlayDisc.style.animation='none';
  const slot=document.getElementById('pause-screen-extensions'),next=slot.nextSibling,frame=()=>new Promise(requestAnimationFrame);
  const boxes=()=>Object.fromEntries(['logo','details','plot','progress-wrap','close-btn','disc','extensions'].map(name=>[name,document.getElementById(`pause-screen-${name}`)]).filter(([,e])=>e?.getClientRects().length).map(([name,e])=>{const r=e.getBoundingClientRect();return [name,[r.left,r.top,r.right,r.bottom].map(Math.round)];}));
  const empty=boxes();slot.remove();const without=boxes();next.before(slot);
  const section=lines=>{const e=document.createElement('section');e.innerHTML='<div>Somebody as somebody else</div>'.repeat(lines);return e;};
  slot.append(section(1),section(1));await frame();const filled=boxes(),two=[...slot.children].map(e=>e.getBoundingClientRect()).map(r=>[r.top,r.bottom].map(Math.round));
  slot.append(section(80));await frame();const full=boxes(),scrolls=slot.scrollHeight>slot.clientHeight;
  slot.replaceChildren(document.createComment('what a template leaves'));await frame();return {empty,without,filled,two,full,scrolls,after:boxes()};
 });
 expect(seen.empty).toEqual(seen.without);expect(seen.after).toEqual(seen.without);
 if(!shown){expect(seen.filled).toEqual(seen.without);return;}
 expect(seen.without.disc,'where the disc shows, the slot does').toBeTruthy();
 for(const {extensions:slot,...parts} of [seen.filled,seen.full]){
  expect(Object.keys(parts)).toEqual(['logo','details','plot','progress-wrap','close-btn']);
  for(const [name,box] of Object.entries(parts))expect(slot[2]<=box[0]||box[2]<=slot[0]||slot[3]<=box[1]||box[3]<=slot[1],`${name} ${box} and the slot ${slot}`).toBe(true);
  expect(slot[0]>=0&&slot[1]>=0&&slot[2]<=width&&slot[3]<=height,`the slot ${slot} is on the screen`).toBe(true);
 }
 expect(seen.two[0][1],'one below the other').toBeLessThanOrEqual(seen.two[1][0]);expect(seen.scrolls).toBe(true);expect(seen.full.extensions[3]-seen.full.extensions[1]).toBeLessThanOrEqual(Math.ceil(height*0.7)+1);
});
