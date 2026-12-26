const {test,expect}=require('@playwright/test');
const {openPage,runScripts,sharedRuntime}=require('./helpers/shared-page.cjs');
// canopy K1: ui-kit.js publishes featureContext in production; these fixtures load features without it.
const scripts=[...sharedRuntime(),...['core','styles','deck','activity','page'].map(file=>`enhanced/catchup/catchup-${file}.js`),'extras/activity-page.js'];
async function setup(page) {
 await openPage(page,'<main></main>');
 await page.evaluate(()=>{
  let epoch=0;const callbacks=new Map();window.calls=[];window.toasts=[];window.fail=false;
  const item=id=>({Id:id,Name:id,Type:'Movie',ImageTags:{Primary:'poster'},UserData:{Played:false,PlayCount:0,PlaybackPositionTicks:0}});
  window.JellyfinEnhanced={internals:{},pluginConfig:{CatchUpEnabled:true,ActivityFeedEnabled:true,ActivityFeedShowWatched:true,ActivityFeedShowReviewed:true},session:{getEpoch:()=>epoch,isCurrent:e=>e===epoch,onUserChange:(k,f)=>callbacks.set(k,f)},t:()=>'',toast:m=>window.toasts.push(m),core:{ui:{skeletonGridHtml:()=>''},api:{jf:async(path,opts)=>{window.calls.push(path);if(path==='/Users/Me')return {Policy:{IsAdministrator:false}};if(opts?.method){if(window.fail)throw Error('fixture offline');return {};}if(path.includes('/Seasons?'))return {Items:[1,2,3].map(n=>({Id:`s${n}`,Name:`Season ${n}`,IndexNumber:n,ChildCount:4}))};return {Items:path.includes('IncludeItemTypes=Series')?[{...item('Series'),Type:'Series'}]:[item('First'),item('Second'),item('Third')]};},plugin:async(path)=>{window.calls.push(path);if(path==='/catchup/event')return {};if(window.fail)throw Error('fixture offline');return {items:Array.from({length:path.includes('100')?100:50},(_,n)=>({ActivityType:n%2?'Reviewed':'Watched',UserId:'u',UserName:'Viewer',Timestamp:n,Item:{Id:String(n),Name:`Movie ${n}`}}))};}}}};
  window.changeAccount=()=>{epoch++;callbacks.forEach(fn=>fn());};
  window.ApiClient={getCurrentUserId:()=> 'user',getUrl:p=>{if(!p)throw Error('Url name cannot be empty');return location.origin+p;},getImageUrl:()=>''};
 });
 await runScripts(page,scripts);
}
test('fixture Catch Up keyboard journey, failure recovery, season selection and account teardown',async({page})=>{
 await setup(page);await page.evaluate(()=>window.JellyfinEnhanced.catchUpPage.renderPage(document.querySelector('main')));
 const top=page.locator('.je-catchup-card:not(.leaving):not(.back) h2');await expect(top).toHaveText('First');
 await page.keyboard.press('ArrowLeft');await expect(top).toHaveText('Second');await page.keyboard.press('Backspace');await expect(top).toHaveText('First');
 await page.evaluate(()=>window.fail=true);await page.keyboard.press('ArrowRight');await expect(top).toHaveText('Second');
 // The save failed: the title is named, and is back behind the one that may be under a finger by now.
 await expect.poll(()=>page.evaluate(()=>window.toasts)).toEqual(['First was not marked as watched. It is back in the pile.']);await expect(top).toHaveText('Second');
 await page.evaluate(()=>window.fail=false);await page.keyboard.press('ArrowUp');await expect(top).toHaveText('First');
 await page.getByRole('button',{name:'Shows',exact:true}).click();await expect(top).toHaveText('Series');await page.locator('.je-catchup-buttons .r').click();await page.locator('.je-catchup-grid button').nth(1).click();await expect(page.locator('.je-catchup-grid .on')).toHaveCount(2);
 await page.getByRole('button',{name:'Mark 2 season(s) watched',exact:true}).click();await expect.poll(()=>page.evaluate(()=>window.calls.filter(p=>p.includes('/UserPlayedItems/')))).toContain('/UserPlayedItems/s2?userId=user');
 await page.evaluate(()=>window.changeAccount());await expect(page.locator('.je-catchup')).toBeEmpty();
});
// Upstream c930a60b: the whole feed in one read, paged here 20 rows a section at a time with Show more.
// Paging and filters; nothing here looks at the list's phone paddings. Catch Up, above, runs on the phone.
test('fixture Activity paging, filter, failed refresh recovery and account switch',{ tag: '@desktop-only' },async({page})=>{
 await setup(page);await page.evaluate(()=>{const P=window.JellyfinEnhanced.activityPage;P.injectStyles();return P.renderForCustomTab(document.querySelector('main'));});
 // Rows are made for the screen, the others as somebody scrolls down to them.
 const all=async count=>expect(async()=>{await page.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight));expect(await page.locator('.je-activity-section:not([hidden]) .je-activity-row').count()).toBe(count);}).toPass();
 expect(await page.locator('.je-activity-row').count()).toBeLessThan(40);await all(40);await page.getByRole('button',{name:'Show more',exact:true}).first().click();await all(45);await expect.poll(()=>page.evaluate(()=>window.calls.filter(p=>p.startsWith('/activity')))).toEqual(['/activity?limit=200']);
 await page.getByRole('combobox',{name:'Activity type'}).selectOption('Reviewed');await all(20);
 await page.evaluate(()=>window.fail=true);await page.getByRole('button',{name:'Refresh',exact:true}).click();await expect(page.locator('.je-not-updated')).not.toHaveAttribute('hidden');await expect(page.locator('.je-activity-section:not([hidden]) .je-activity-row')).toHaveCount(20);
 await page.evaluate(()=>window.fail=false);await page.getByRole('button',{name:'Refresh',exact:true}).click();await expect(page.locator('.je-not-updated')).toHaveAttribute('hidden','');await expect(page.locator('.je-activity-section:not([hidden]) .je-activity-row')).toHaveCount(20);
 await page.evaluate(()=>window.changeAccount());await expect(page.locator('.je-activity-feed')).toBeEmpty();
 // With nothing on the screen yet, a failure says so in each section.
 await page.evaluate(()=>{window.fail=true;return window.JellyfinEnhanced.activityPage.renderForCustomTab(document.querySelector('main'));});await expect(page.locator('.je-page-state[role="alert"]')).toHaveCount(2);
});
// It sets the phone's width itself.
test('on a phone Catch Up and Activity keep as much room at the screen\'s sides as Jellyfin\'s Home',{ tag: '@desktop-only' },async({page})=>{
 await setup(page);await page.setViewportSize({width:390,height:844});
 const room=parts=>page.evaluate(parts=>{const host=document.querySelector('main').getBoundingClientRect(),boxes=[...document.querySelectorAll(parts)].map(e=>e.getBoundingClientRect());
  return Math.min(...boxes.map(box=>box.left-host.left),...boxes.map(box=>host.right-box.right));},parts);
 await page.evaluate(()=>window.JellyfinEnhanced.catchUpPage.renderPage(document.querySelector('main')));await expect(page.locator('.je-catchup-card h2').first()).toBeVisible();
 expect(await room('.je-catchup-head')).toBeGreaterThanOrEqual(12);
 await page.evaluate(()=>{const main=document.querySelector('main');main.textContent='';const P=window.JellyfinEnhanced.activityPage;P.injectStyles();return P.renderForCustomTab(main);});await expect(page.locator('.je-activity-row').first()).toBeVisible();
 expect(await room('.je-activity-section-header, .je-activity-row, .je-page-topbar')).toBeGreaterThanOrEqual(12);
});
