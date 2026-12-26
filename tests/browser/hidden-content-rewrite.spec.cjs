const {test,expect,openPage,runScripts,sharedRuntime}=require('./helpers/shared-page.cjs');
const {expectChosenShows}=require('./helpers/forced-colors.cjs');
const path=require('node:path');
const fs=require('node:fs');
const jsRoot=path.resolve(__dirname,'../../Jellyfin.Plugin.JellyfinEnhanced/js');
const entries=JSON.parse(fs.readFileSync(path.join(jsRoot,'component-scripts.json'),'utf8')).filter(p=>/^(enhanced\/hiddencontent\/|enhanced\/homeremoval\/)/.test(p));
async function setup(page){
 await openPage(page,'<div class="section nextup"><h2>Next Up</h2><div class="card" data-id="episode"><div class="cardBox"><span class="cardText">Episode</span></div></div></div><div class="section"><h2>Library</h2><div class="card" data-id="episode"><div class="cardBox">Same episode</div></div></div>');
 await page.evaluate(()=>{
  window.stored={items:{},settings:{showHideConfirmation:false}};
  window.ApiClient={getCurrentUserId:()=> 'current',getUrl:p=>p,getDisplayPreferences:async()=>({CustomPrefs:{}}),ajax:async request=>{
   // Every save reads the stored list first: the list the page loaded, then the last one written.
   if(request.type==='GET'&&request.url.includes('/hidden-content.json'))return structuredClone(window.stored);
   if(request.type==='POST'){if(request.url.includes('/hidden-content.json'))window.stored=JSON.parse(request.data);return {success:true};}
   return {Items:[]};
  }};
  window.JellyfinEnhanced={internals:{},userConfig:{hiddenContent:{items:{},settings:{showHideConfirmation:false}}},pluginConfig:{HiddenContentEnabled:true},currentSettings:{removeContinueWatchingEnabled:true},state:{removeContext:null},
   session:{getEpoch:()=>0,isCurrent:()=>true,userScopedKey:key=>key,onUserChange:()=>()=>{}},
   t:key=>key,helpers:{isAdmin:()=>true,debounce:fn=>fn,addCSS:(id,css)=>{const s=document.createElement('style');s.id=id;s.textContent=css;document.head.append(s);},onBodyMutation:()=>{},onViewPage:()=>{},onSidebarRebuilt:()=>{},isActiveTabContainer:()=>true,observeTabContainers:()=>{}},
   core:{api:{fetch:async()=>({Items:[]})},ui:{skeletonGridHtml:()=>'<span>Loading</span>',skeletonGrid:()=>Object.assign(document.createElement('div'),{textContent:'Loading'})}}};
 });
 await runScripts(page,[...sharedRuntime(),...entries]);
 await page.evaluate(()=>window.JellyfinEnhanced.initializeHiddenContent());
}
test('scoped filtering hides the Next Up copy and leaves the library copy visible',async({page})=>{
 await setup(page);
 await page.evaluate(()=>window.JellyfinEnhanced.hiddenContent.hideItem({itemId:'episode',name:'Episode',hideScope:'nextup'}));
 await expect(page.locator('.nextup .card')).toBeHidden();
 await expect(page.locator('.section').nth(1).locator('.card')).toBeVisible();
 await page.locator('.je-undo-btn').click();await expect(page.locator('.nextup .card')).toBeVisible();
});
test('forced colours: "Scoped only" shows whether it is on',{ tag: '@chromium-only' },async({page})=>{
 await setup(page);
 await page.evaluate(()=>{const box=document.body.appendChild(document.createElement('div'));window.JellyfinEnhanced.hiddenContentPage.renderForCustomTab(box);});
 await page.locator('.je-hidden-scoped-filter').click();
 await expectChosenShows(page,'.je-hidden-scoped-filter.active','.je-hidden-content-page-search');
});
test('a TV remote gets from the search field to what follows it',{ tag: '@chromium-only' },async({page})=>{
 await setup(page);
 // In a text field Left and Right move the caret; only Down leaves it, and only to what is below.
 const beside=(bar,search)=>page.evaluate(([bar,search])=>{const field=document.querySelector(search).getBoundingClientRect();
  return [...document.querySelector(bar).children].filter(control=>!control.matches(search)&&control.getClientRects().length&&control.getBoundingClientRect().top<field.bottom).map(control=>control.className);},[bar,search]);
 await page.evaluate(()=>{document.documentElement.classList.add('layout-tv');const box=document.body.appendChild(document.createElement('div'));window.JellyfinEnhanced.hiddenContentPage.renderForCustomTab(box);});
 await expect(page.locator('.je-hidden-scoped-filter')).toBeVisible();
 expect(await beside('.je-hidden-content-toolbar','.je-hidden-content-page-search')).toEqual([]);
 await page.evaluate(()=>window.JellyfinEnhanced.hiddenContent.showManagementPanel());
 await expect(page.locator('.je-hidden-management-unhide-all')).toBeVisible();
 expect(await beside('.je-hidden-management-toolbar','.je-hidden-management-search')).toEqual([]);
});
