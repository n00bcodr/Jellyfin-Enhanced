const {test,expect,openPage,runScripts,sharedRuntime}=require('./helpers/shared-page.cjs');
const {controlTime,fastForward}=require('./helpers/fast-forward.cjs');
const {expectChosenShows,groundContrast}=require('./helpers/forced-colors.cjs');
test.beforeEach(async({page})=>{const errors=[];page.on('pageerror',e=>errors.push(e.message));page.__downloadsErrors=errors;});
test.afterEach(async({page})=>{expect(page.__downloadsErrors).toEqual([]);});
async function setup(page){
 await openPage(page,'<div class="mainAnimatedPages"><div class="page" id="indexPage"><div class="tabContent is-active"><div class="jellyfinenhanced requests"></div></div></div></div><div class="jellyfinEnhancedSection"></div>',{hash:'#/home'});
 await controlTime(page);
 await page.evaluate(()=>{
  const resources=[];window.calls=[];window.notices=[];window.actionMode='success';
  const escape=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
  const JE=window.JellyfinEnhanced={internals:{},pluginConfig:{DownloadsPageEnabled:true,DownloadsPagePollingEnabled:true,DownloadsPollIntervalSeconds:1,JellyseerrEnabled:true,DownloadsShowHistory:true},
   session:{getEpoch:()=>0,isCurrent:()=>true,onUserChange:()=>()=>{}},escapeHtml:escape,t:()=>'',toast:s=>window.notices.push(s),cdn:{selfhst:()=>''},
   helpers:{clearAvatarObjectUrlCache(){},hydrateAvatarImages(){},isAdmin:()=>false,onSidebarRebuilt(){},onNavigate:()=>()=>{},isActiveTabContainer:el=>el.isConnected&&!!el.closest('.tabContent.is-active')&&!el.closest('.hide'),observeTabContainers:(_,selector,cb)=>{const ob=new MutationObserver(cb);ob.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class']});return()=>ob.disconnect();}},
   core:{ui:{injectCss:(id,css)=>{const s=document.createElement('style');s.id=id;s.textContent=css;document.head.append(s);},skeletonGrid:()=>Object.assign(document.createElement('div'),{innerHTML:'<div>Loading</div>'}),isTvLayout:()=>false},lifecycle:{register:()=>({track:r=>{resources.push(r);return r;},untrack:r=>{const i=resources.indexOf(r);if(i>=0)resources.splice(i,1);}})},api:{plugin:async(p,o)=>{
    window.calls.push([p,o]);
    if(o?.method==='POST'){if(window.actionMode==='fail')throw {status:403};return {};}
    if(p.startsWith('/arr/queue'))return {items:[{id:'1',title:'Alpha',source:'Sonarr',status:'Downloading',progress:30},{id:'2',title:'Beta',source:'Radarr',status:'Paused',progress:50}]};
    if(p.startsWith('/arr/requests'))return {requests:[{id:5,title:'Request',requestStatus:1,mediaStatus:'Pending'}],canApproveRequests:true,totalPages:2};
    return {items:[{id:'h',title:'Imported',eventType:'imported'}]};
   }}}};
   window.ApiClient={getCurrentUserId:()=>'0',serverAddress:()=>location.origin,getUrl:p=>p,ajax:async()=>({results:[]})};
   window.dispose=()=>{resources.splice(0).forEach(r=>typeof r==='function'?r():typeof r==='number'?clearInterval(r):r.abort?.());};
 });
 await runScripts(page,[...sharedRuntime(),...['styles','data','render-helpers','render-cards','render','actions','init'].map(name=>'arr/requests/requests-page-'+name+'.js')]);
 await page.evaluate(()=>window.JellyfinEnhanced.downloadsPage.initialize());
 await page.evaluate(()=>window.JellyfinEnhanced.downloadsPage.showPage());
 await expect(page.locator('.je-download-card')).toHaveCount(2);
}
test('shipped assets support search, status filters, paging, and one non-retried failed approval',async({page})=>{
 await setup(page);
 await page.locator('.je-downloads-search-toggle').click();await page.locator('.je-downloads-search-input').fill('Beta');await fastForward(page,500);await expect(page.locator('.je-download-card')).toHaveCount(1);await expect(page.locator('.je-download-card')).toContainText('Beta');
 await page.locator('.je-downloads-search-toggle').click();await page.locator('[data-tab="paused"]').click();await expect(page.locator('.je-download-card')).toHaveCount(1);
 await page.locator('.je-requests-section .je-pagination button').last().click();expect(await page.evaluate(()=>window.JellyfinEnhanced.downloadsPage._state.requestsPage)).toBe(2);
 await page.evaluate(()=>{window.actionMode='fail';window.JellyfinEnhanced.downloadsPage.stopPolling();});await page.locator('.je-request-approve-btn').click();await expect(page.locator('.je-request-approve-btn')).toBeEnabled();
 expect(await page.evaluate(()=>window.calls.filter(([,o])=>o?.method==='POST'))).toEqual([['/arr/requests/5/approve',{method:'POST',skipRetry:true,timeoutMs:90_000}]]);
 expect(await page.evaluate(()=>window.notices)).toHaveLength(1);await page.evaluate(()=>window.dispose());
});
test('forced colours: the chosen tabs and how far a download is show',{ tag: '@chromium-only' },async({page})=>{
 await setup(page);
 await page.evaluate(()=>{window.JellyfinEnhanced.pluginConfig.DownloadsPageShowIssues=true;return window.JellyfinEnhanced.downloadsPage.refresh();});
 await expect(page.locator('.je-issues-tab').first()).toBeVisible();
 for(const kind of ['downloads','requests','issues'])await expectChosenShows(page,`.je-${kind}-tab.active`,`.je-${kind}-tab:not(.active)`);
 expect(await groundContrast(page,'.je-download-progress-bar','.je-download-progress')).toBeGreaterThanOrEqual(3);
 await page.locator('.je-downloads-search-toggle').click();
 await expectChosenShows(page,'.je-downloads-search-toggle.active','.je-downloads-tab:not(.active)');
 await page.evaluate(()=>window.dispose());
});
