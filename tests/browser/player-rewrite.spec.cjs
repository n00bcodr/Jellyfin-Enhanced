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
