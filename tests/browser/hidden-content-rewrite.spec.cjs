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
for(const viewport of [{width:375,height:667},{width:1280,height:800}])test(`every entry of a long list can be reached in the management window at ${viewport.width}x${viewport.height}`,{ tag: '@chromium-only' },async({page})=>{
 await page.setViewportSize(viewport);
 await setup(page);
 await page.evaluate(()=>{const {hiddenContent}=window.JellyfinEnhanced;for(let n=1;n<=40;n++)hiddenContent.hideItem({itemId:'film'+n,name:'Film '+n,type:'Movie',tmdbId:String(100+n)});hiddenContent.showManagementPanel();});
 const last=page.locator('.je-hidden-item-unhide').last();
 await expect(page.locator('.je-hidden-item-unhide')).toHaveCount(40);
 // To the end of whatever a finger or a wheel can scroll; what is clipped (overflow: hidden) neither can.
 await page.evaluate(()=>{for(const e of document.querySelectorAll('.je-hidden-management-overlay,.je-hidden-management-overlay *'))if(/auto|scroll/.test(getComputedStyle(e).overflowY))e.scrollTop=e.scrollHeight;});
 const pressable=()=>last.evaluate(button=>{const box=button.getBoundingClientRect();return document.elementFromPoint(box.left+box.width/2,box.top+box.height/2)===button;});
 await expect.poll(pressable,{message:'the last Unhide button is on the screen after scrolling to the end'}).toBe(true);
});
test('on a phone the search and "Unhide All" of the management window are inside it, in a longer language too',{ tag: '@chromium-only' },async({page})=>{
 await page.setViewportSize({width:375,height:667});
 await setup(page);
 const spill=await page.evaluate(()=>{
  window.JellyfinEnhanced.hiddenContent.showManagementPanel();
  const toolbar=document.querySelector('.je-hidden-management-toolbar'),button=toolbar.querySelector('.je-hidden-management-unhide-all'),search=toolbar.querySelector('.je-hidden-management-search');
  const over=()=>{const box=toolbar.getBoundingClientRect(),inside=box.right-parseFloat(getComputedStyle(toolbar).paddingRight);return [search,button].map(e=>Math.max(0,Math.round(e.getBoundingClientRect().right-inside)));};
  return ['Unhide All','Alles Ausgeblendete wieder einblenden'].map(label=>{button.textContent=label;return [...over(),search.getBoundingClientRect().width>=100];});
 });
 expect(spill).toEqual([[0,0,true],[0,0,true]]);
});
test('the window for adding titles fits the screen, and only its results scroll',{ tag: '@chromium-only' },async({page})=>{
 await page.setViewportSize({width:1280,height:800});
 await setup(page);
 const scrolls=await page.evaluate(()=>{
  window.JellyfinEnhanced.hiddenContentPage.injectStyles();
  document.body.insertAdjacentHTML('beforeend',`<div class="je-hidden-management-overlay je-hidden-admin-add-overlay"><div class="je-hidden-management-panel"><div class="je-hidden-management-grid">${'<div class="je-hidden-item-card"><div class="je-hidden-item-poster"></div></div>'.repeat(60)}</div></div></div>`);
  return ['.je-hidden-admin-add-overlay','.je-hidden-admin-add-overlay .je-hidden-management-grid'].map(selector=>{const e=document.querySelector(selector);return e.scrollHeight>e.clientHeight;});
 });
 expect(scrolls).toEqual([false,true]);
});
