const {test,expect}=require('@playwright/test');
const {openPage,runScripts,sharedRuntime}=require('./helpers/shared-page.cjs');
// canopy K1: ui-kit.js publishes featureContext in production; these fixtures load features without it.
const scripts=[...sharedRuntime(),...['core','styles','deck','activity','page'].map(file=>`enhanced/catchup/catchup-${file}.js`),'extras/activity-page.js'];
async function setup(page) {
 await openPage(page,'<main></main>');
 await page.evaluate(()=>{
  let epoch=0;const callbacks=new Map();window.calls=[];window.toasts=[];window.fail=false;
  const item=id=>({Id:id,Name:id,Type:'Movie',ImageTags:{Primary:'poster'},UserData:{Played:false,PlayCount:0,PlaybackPositionTicks:0}});
  window.JellyfinEnhanced={internals:{},pluginConfig:{CatchUpEnabled:true,ActivityFeedEnabled:true,ActivityFeedShowWatched:true,ActivityFeedShowReviewed:true,ShowUserReviews:true},session:{getEpoch:()=>epoch,isCurrent:e=>e===epoch,onUserChange:(k,f)=>callbacks.set(k,f)},t:()=>'',toast:m=>window.toasts.push(m),core:{ui:{skeletonGridHtml:()=>''},api:{jf:async(path,opts)=>{window.calls.push(path);if(path==='/Users/Me')return {Policy:{IsAdministrator:false}};if(opts?.method){if(window.fail)throw Error('fixture offline');return {};}if(path.includes('/Seasons?'))return {Items:[1,2,3].map(n=>({Id:`s${n}`,Name:`Season ${n}`,IndexNumber:n,ChildCount:4}))};return {Items:path.includes('IncludeItemTypes=Series')?[{...item('Series'),Type:'Series'}]:[item('First'),item('Second'),item('Third')]};},plugin:async(path)=>{window.calls.push(path);if(path==='/catchup/event')return {};if(window.fail)throw Error('fixture offline');return {items:Array.from({length:path.includes('100')?100:50},(_,n)=>({ActivityType:n%2?'Reviewed':'Watched',UserId:'u',UserName:'Viewer',Timestamp:n,Item:{Id:String(n),Name:`Movie ${n}`}}))};}}}};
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
// A picture is no stop of its own: the link beside it opens the same title. So that link has to show that it is chosen.
test('fixture Activity with the keys: each row is one stop, which opens what its picture opens, and its whole ring shows',{ tag: '@desktop-only' },async({page})=>{
 await page.addInitScript(()=>{window.opened=[];window.Emby={Page:{showItem:id=>window.opened.push(id)}};});
 await setup(page);await page.evaluate(()=>{const P=window.JellyfinEnhanced.activityPage;P.injectStyles();return P.renderForCustomTab(document.querySelector('main'));});
 const row=n=>page.locator('.je-activity-section:not([hidden]) .je-activity-row').nth(n);
 await page.getByRole('button',{name:'Refresh',exact:true}).focus();
 for(const n of [0,1,2]){
  await page.keyboard.press('Tab');await expect(row(n).getByRole('link')).toBeFocused();
  expect(await row(n).getByRole('link').evaluate(link=>{
   const ring=getComputedStyle(link),out=parseFloat(ring.outlineWidth)+parseFloat(ring.outlineOffset),line=link.closest('.je-activity-line').getBoundingClientRect(),box=link.getBoundingClientRect();
   return {ring:ring.outlineStyle!=='none'&&parseFloat(ring.outlineWidth)>=2,cut:[line.left-(box.left-out),line.top-(box.top-out),box.bottom+out-line.bottom].filter(by=>by>0.01)};
  })).toEqual({ring:true,cut:[]});
  await page.keyboard.press('Enter');await row(n).locator('.je-activity-thumb, .je-activity-icon:not(.je-activity-avatar-icon)').click();
  const [byKey,byPicture,...more]=await page.evaluate(()=>window.opened.splice(0));expect(byKey).toBeTruthy();expect([byPicture,...more]).toEqual([byKey]);
  await row(n).getByRole('link').focus();
 }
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
// A card is a picture of a film with its name, what it is, and two lines about it. The header of Jellyfin takes 48 pixels.
test('on every phone, also held sideways, a whole Catch Up card and its buttons fit under the header, and its text can be read',{ tag: '@desktop-only' },async({page})=>{
 await setup(page);const seen={},want={};
 await page.evaluate(()=>{const api=window.JellyfinEnhanced.core.api,jf=api.jf;api.jf=async(path,options)=>{const answer=await jf(path,options);
  return answer.Items?{Items:answer.Items.map(item=>({...item,ProductionYear:2019,RunTimeTicks:58330000000,CommunityRating:7.5,Genres:['Family','Animation'],Overview:'A group of misfits encounter a young Yeti named Everest, and they set off to reunite the creature with his family.'}))}:answer;};});
 for(const [width,height] of [[568,320],[667,375],[812,375],[932,430],[320,568],[375,667],[1024,600]]){
  await page.setViewportSize({width,height});await page.evaluate(()=>{const main=document.querySelector('main');main.textContent='';return window.JellyfinEnhanced.catchUpPage.renderPage(main);});
  await expect(page.locator('.je-catchup-card:not(.back) h2')).toBeAttached();
  seen[`${width}x${height}`]=await page.evaluate(()=>{const box=part=>document.querySelector(part).getBoundingClientRect(),card=box('.je-catchup-card:not(.back)'),text=[...document.querySelectorAll('.je-catchup-card:not(.back) :is(h2,p,.ov)')].map(part=>part.getBoundingClientRect()),picture=box('.je-catchup-card:not(.back) img'),stage=box('.je-catchup-stage');
   return {name:text[0].width>=120||`${text[0].width} wide`,picture:picture.width>=100&&picture.height>=140||`${picture.width}x${picture.height}`,
    text:text.every(part=>part.height>0&&part.top>=card.top&&part.bottom<=card.bottom&&part.right<=card.right)||'cut off',inItsPlace:card.top>=stage.top-1&&card.bottom<=stage.bottom+1,
    fits:(innerHeight<360?card.height:box('.je-catchup-buttons').bottom-8-card.top)<=innerHeight-48};});
  want[`${width}x${height}`]={name:true,picture:true,text:true,inItsPlace:true,fits:true};
 }
 expect(seen).toEqual(want);
});
for(const [where,width,height,tv] of [['a phone 320 wide',320,568,false],['a TV',1920,1080,true]]) test(`the button that says the specials are marked too can be read whole on ${where}`,{ tag: '@desktop-only' },async({page})=>{
 await setup(page);await page.setViewportSize({width,height});
 await page.evaluate(tv=>{const JE=window.JellyfinEnhanced,jf=JE.core.api.jf;document.documentElement.classList.toggle('layout-tv',tv);
  JE.core.api.jf=(path,options)=>path.includes('/Seasons?')?Promise.resolve({Items:[0,...Array.from({length:12},(_,i)=>i+1)].map(n=>({Id:`s${n}`,Name:`Season ${n}`,IndexNumber:n,ChildCount:24,UserData:{UnplayedItemCount:24}}))}):jf(path,options);
  return JE.catchUpPage.renderPage(document.querySelector('main'));},tv);
 await page.getByRole('button',{name:'Shows',exact:true}).click();await expect(page.locator('.je-catchup-card:not(.leaving):not(.back) h2')).toHaveText('Series');
 await page.locator('.je-catchup-buttons .r').click();await page.locator('.je-catchup-grid button').last().click();
 // By its name, as a screen reader says it.
 const mark=page.getByRole('button',{name:'Mark 12 season(s) and the specials watched',exact:true});await expect(mark).toBeVisible();
 expect(await mark.evaluate(node=>{const text=document.createRange();text.selectNodeContents(node);const inner=text.getBoundingClientRect(),box=node.getBoundingClientRect(),frame=node.parentElement.getBoundingClientRect();
  return {whole:inner.left>=box.left&&inner.right<=box.right&&inner.top>=box.top&&inner.bottom<=box.bottom,inside:box.left>=frame.left&&box.right<=frame.right&&box.bottom<=innerHeight};})).toEqual({whole:true,inside:true});
 await page.locator('.je-catchup-grid button').first().click();await expect(page.getByRole('button',{name:'Mark 11 season(s) watched',exact:true})).toBeVisible();
});
for(const [width,height,count] of [[667,375,40],[320,568,30],[375,667,45]]) test(`the question which of ${count} seasons were watched can be scrolled to both its buttons at ${width}x${height}`,{ tag: '@desktop-only' },async({page})=>{
 await setup(page);await page.setViewportSize({width,height});
 await page.evaluate(count=>{const JE=window.JellyfinEnhanced,jf=JE.core.api.jf;
  JE.core.api.jf=(path,options)=>path.includes('/Seasons?')?Promise.resolve({Items:Array.from({length:count},(_,i)=>({Id:`s${i+1}`,Name:`Season ${i+1}`,IndexNumber:i+1,ChildCount:24,UserData:{UnplayedItemCount:24}}))}):jf(path,options);
  return JE.catchUpPage.renderPage(document.querySelector('main'));},count);
 await page.getByRole('button',{name:'Shows',exact:true}).click();await expect(page.locator('.je-catchup-card:not(.leaving):not(.back) h2')).toHaveText('Series');
 await page.locator('.je-catchup-buttons .r').click();const picks=page.locator('.je-catchup-grid button');await expect(picks).toHaveCount(count);
 // On the screen after scrolling to it, and nothing lies over it.
 const reached=button=>button.evaluate(node=>{node.scrollIntoView({block:'nearest'});const box=node.getBoundingClientRect();return box.top>=0&&box.bottom<=innerHeight&&node.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));});
 for(const button of [picks.first(),picks.last(),page.locator('.je-catchup-modal .primary'),page.getByRole('button',{name:'Cancel',exact:true})])expect(await reached(button)).toBe(true);
 // Asked again, it begins at its top.
 await page.getByRole('button',{name:'Cancel',exact:true}).click();await page.locator('.je-catchup-buttons .r').click();await expect(picks).toHaveCount(count);
 expect(await page.locator('.je-catchup-modal h3').evaluate(title=>title.getBoundingClientRect().top)).toBeGreaterThanOrEqual(0);
});
