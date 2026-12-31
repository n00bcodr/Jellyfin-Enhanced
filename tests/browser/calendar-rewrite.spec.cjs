const {test,expect}=require('@playwright/test');
const {openPage,runScripts,sharedRuntime}=require('./helpers/shared-page.cjs');
const {expectChosenShows}=require('./helpers/forced-colors.cjs');
test.use({timezoneId:'America/New_York'});
// canopy K1: ui-kit.js publishes featureContext in production; these fixtures load features without it.
const scripts=[...sharedRuntime(),...['styles','data','render-events','render-views','actions','init'].map(name=>`arr/calendar/calendar-page-${name}.js`)];
async function setup(page,events){
 await openPage(page,'<div class="mainAnimatedPages"></div><div class="jellyfinEnhancedSection"></div>',{hash:'#/calendar'});
 await page.evaluate(()=>{
  let epoch=0;const changes=new Map(),lifes=new Map();window.fail=false;window.pendingLookup=null;window.calls=0;
  const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
  window.JellyfinEnhanced={internals:{},pluginConfig:{CalendarPageEnabled:true},currentSettings:{calendarDefaultViewMode:'agenda'},t:k=>k,escapeHtml:esc,cdn:{selfhst:()=>''},saveUserSettings:async()=>{},
   session:{getEpoch:()=>epoch,isCurrent:e=>e===epoch,getServerId:()=> 'server',userScopedKey:k=>k+':u'+epoch,onUserChange:(k,f)=>{changes.set(k,f);return()=>changes.delete(k);}},
   helpers:{onNavigate:f=>{window.addEventListener('hashchange',f);return()=>window.removeEventListener('hashchange',f);},onSidebarRebuilt:()=>()=>{},isActiveTabContainer:el=>el.isConnected&&!el.closest('.hide')},
   core:{api:{plugin:async path=>{
    if(path.startsWith('/items/'))return await new Promise(r=>window.pendingLookup=r);
    window.calls++;if(window.fail)throw new TypeError('invalid response');
    return {events:window.events??[1,2].map(n=>({id:'episode'+n,title:'Calendar show',type:'Series',source:'Sonarr',releaseType:'Episode',releaseDate:'2026-03-08',seasonNumber:1,episodeNumber:n,hasFile:true,tmdbId:7}))};
   }},ui:{injectCss:(id,css)=>{if(document.getElementById(id))return;const s=document.createElement('style');s.id=id;s.textContent=css;document.head.appendChild(s);},skeletonGridHtml:()=>'<div>loading</div>'},lifecycle:{register:k=>{
    if(lifes.has(k))return lifes.get(k);const rs=[];const life={track:r=>(rs.push(r),r),untrack:r=>{const i=rs.indexOf(r);if(i>=0)rs.splice(i,1);},addListener:(el,type,fn,c)=>{el.addEventListener(type,fn,c);rs.push(()=>el.removeEventListener(type,fn,c));},teardown:()=>rs.splice(0).forEach(f=>f())};lifes.set(k,life);return life;
   }}}};
  window.changeUser=()=>{epoch++;changes.forEach(f=>f());};
 });
 if(events)await page.evaluate(events=>{window.events=events;},events);
 await runScripts(page,scripts);
 await page.evaluate(()=>{window.JellyfinEnhanced.internals.calendarPage.state.currentDate=new Date(2026,2,8);window.JellyfinEnhanced.calendarPage.initialize();});
 if(events)await expect(page.locator('.je-calendar-agenda-event').first()).toBeVisible();else await expect(page.locator('.je-calendar-agenda-event')).toHaveCount(1);
}
test('generated calendar switches views, expands episodes, retries errors, rejects account-stale navigation and remounts',async({page},testInfo)=>{
 await setup(page);
 await page.locator('.je-calendar-group-toggle').click();await expect(page.locator('.je-calendar-agenda-event')).toHaveCount(2);
 await page.getByRole('button',{name:'calendar_day',exact:true}).click();await expect(page.locator('.je-calendar-day-hours')).toBeVisible();
 await page.locator('.je-calendar-mode-btn[data-mode=cards]').click();await expect(page.locator('.je-calendar-card')).toHaveCount(2);
 // A failed read takes nothing off the screen: the days stay, with a line over them and the button that asks once more.
 await page.evaluate(()=>{window.fail=true;return window.JellyfinEnhanced.calendarPage.refresh();});await expect(page.locator('.je-not-updated')).toContainText('calendar_load_failed');await expect(page.locator('.je-calendar-card')).toHaveCount(2);
 await page.evaluate(()=>window.fail=false);await page.getByRole('button',{name:'calendar_retry',exact:true}).click();await expect(page.locator('.je-not-updated')).toBeHidden();await expect(page.locator('.je-calendar-card')).toHaveCount(2);
 await page.locator('.je-calendar-card').first().click();await expect.poll(()=>page.evaluate(()=>typeof window.pendingLookup)).toBe('function');
 await page.evaluate(()=>{window.changeUser();window.pendingLookup('old-private-item');});await expect(page).toHaveURL(/#\/calendar$/);await expect(page.locator('.je-calendar-card')).toHaveCount(0);
 await page.evaluate(()=>{const JE=window.JellyfinEnhanced;const target=document.createElement('div');target.id='custom-mount';document.body.appendChild(target);window.fail=true;JE.calendarPage.renderForCustomTab(target);});
 // With nothing on the screen yet, a failure says so.
 await expect(page.locator('#custom-mount').getByRole('alert')).toContainText('calendar_load_failed');await page.evaluate(()=>window.fail=false);await page.locator('#custom-mount').getByRole('button',{name:'calendar_retry',exact:true}).click();
 await expect(page.locator('#custom-mount .je-calendar-card')).toHaveCount(1);
 if(process.env.JE_BROWSER_SHOTS)await page.screenshot({path:testInfo.outputPath('calendar-interaction.png'),fullPage:true});
});
test('on a wide screen the first day of a month stands under its weekday, on a phone at the start of its row',{ tag: '@chromium-only' },async({page})=>{
 await setup(page);
 const first=page.locator('.je-calendar-month-grid .je-calendar-day:not(.je-calendar-day-placeholder)').first(),left=at=>at.evaluate(el=>Math.round(el.getBoundingClientRect().left));
 await page.setViewportSize({width:1600,height:900});
 await page.getByRole('button',{name:'calendar_month',exact:true}).click();
 // 1 March 2026 is a Sunday, the last day of a week that begins on Monday.
 await expect(page.locator('.je-calendar-weekday')).toHaveCount(7);
 expect(await left(first)).toBe(await left(page.locator('.je-calendar-weekday').last()));
 await page.setViewportSize({width:412,height:915});
 expect(await left(first)).toBe(await left(page.locator('.je-calendar-month-grid')));
});
/** March 2026 with three episodes on every other day and a film on the days between. */
const march=Array.from({length:31},(_,at)=>at%2?[{id:'film'+at,title:'Film '+at,type:'Movie',source:'Radarr',releaseType:'CinemaRelease',releaseDate:`2026-03-${String(at+1).padStart(2,'0')}`,tmdbId:900+at}]
 :[1,2,3].map(n=>({id:`episode${at}-${n}`,title:`Show ${n}`,type:'Series',source:'Sonarr',releaseType:'Episode',releaseDate:`2026-03-${String(at+1).padStart(2,'0')}`,seasonNumber:1,episodeNumber:at+1,tmdbId:n}))).flat();
const press=(page,call)=>page.evaluate(call=>document.querySelector(`.je-calendar-legend-item[onclick*="${call}"]`).click(),call);
const still=page=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
test('a filter leaves somebody who has scrolled where they are',async({page})=>{
 await setup(page,march);
 await page.setViewportSize({width:412,height:915});
 await page.getByRole('button',{name:'calendar_month',exact:true}).click();
 await page.locator('.je-calendar-sidebar-toggle').click();
 await page.evaluate(()=>scrollTo(0,200));await still(page);
 await press(page,"toggleFilter('CinemaRelease')");await still(page);
 expect(await page.evaluate(()=>scrollY)).toBe(200);
});
test('in the agenda the date that is read keeps its place when a filter takes others away',{ tag: '@desktop-only' },async({page})=>{
 await setup(page,march);
 await page.setViewportSize({width:1600,height:900});
 const row=page.locator('.je-calendar-agenda-row').filter({hasText:'Mar 21'}),top=()=>row.evaluate(el=>Math.round(el.getBoundingClientRect().top));
 await expect(async()=>{await page.evaluate(()=>scrollBy(0,600));expect(await row.count()).toBe(1);}).toPass();
 // The first one on the screen: that is the one a browser holds on to. The height of days that were never near the screen is a
 // guess (calendar-page.css), so a scroll over them can end at another date. It is made again until this one is the first.
 const first=()=>page.locator('.je-calendar-agenda-row').evaluateAll(days=>days.find(day=>day.getBoundingClientRect().bottom>0).textContent);
 await expect(async()=>{await row.evaluate(el=>scrollBy(0,el.getBoundingClientRect().top+10));await still(page);expect(await first()).toContain('Mar 21');}).toPass();
 const before=await top();
 await press(page,"toggleFilter('Episode')");await still(page);
 await expect(page.locator('.je-calendar-agenda-row').filter({hasText:'Mar 20'})).toHaveCount(0);
 expect(Math.abs(await top()-before)).toBeLessThan(3);
});
test('somebody who pulls the scroll bar far down stays there while the days are made',async({page})=>{
 await setup(page,march);
 await page.setViewportSize({width:412,height:915});
 await page.getByRole('button',{name:'calendar_month',exact:true}).click();
 await page.locator('.je-calendar-mode-btn[data-mode=cards]').click();
 const days=page.locator('.je-calendar-month-grid .je-calendar-day:not(.je-calendar-day-placeholder)');
 expect(await days.count()).toBeLessThan(20);
 const half=await page.evaluate(()=>{const half=Math.round(document.documentElement.scrollHeight/2);scrollTo(0,half);return half;});
 // The days follow in steps, each in a frame of its own, until what is left to make begins below the screen.
 await expect.poll(()=>page.evaluate(()=>{const rest=document.querySelector('.je-calendar-month-grid > [aria-hidden]:not(.je-calendar-day)');return rest?rest.getBoundingClientRect().top>innerHeight:true;})).toBe(true);
 expect(await page.evaluate(()=>[...document.querySelectorAll('.je-calendar-month-grid .je-calendar-day')].some(day=>{const {top,bottom}=day.getBoundingClientRect();return top<innerHeight&&bottom>0;}))).toBe(true);
 // The height of days above the screen is a guess until they come near it (calendar-page.css), so the number may change a little. Carried on with what is left to make, it was three screens.
 expect(Math.abs(await page.evaluate(()=>scrollY)-half)).toBeLessThan(450);
});
test('forced colours: the chosen view, look and filters of the calendar show',{ tag: '@chromium-only' },async({page})=>{
 await setup(page);
 await expectChosenShows(page,'.je-calendar-view-btn.active','.je-calendar-view-btn:not(.active)');
 await page.getByRole('button',{name:'calendar_day',exact:true}).click();
 await expectChosenShows(page,'.je-calendar-mode-btn.active','.je-calendar-mode-btn:not(.active)');
 await page.locator('.je-calendar-legend-item').first().click();
 await expectChosenShows(page,'.je-calendar-legend-item.active','.je-calendar-legend-item:not(.active)');
 await expectChosenShows(page,'.je-calendar-filter-btn.active','.je-calendar-filter-btn:not(.active)');
 await page.locator('.je-calendar-filter-invert').click();
 await expectChosenShows(page,'.je-calendar-filter-invert.active','.je-calendar-filter-btn:not(.active)');
});
test('the filters of a closed filter bar are out of reach of the keys and the remote, and the bar opens with a movement',async({page})=>{
 await page.setViewportSize({width:375,height:667});
 await setup(page);
 const bar=page.locator('.je-calendar-sidebar'),toggle=page.locator('.je-calendar-sidebar-toggle');
 // Jellyfin's remote goes to whatever has a size, seen or not (focusManager.js, nav).
 const reached=()=>page.locator('.je-calendar-sidebar-content button').evaluateAll(all=>all.filter(button=>button.getBoundingClientRect().height>0).length);
 await expect(bar).toHaveClass(/is-collapsed/);
 await expect.poll(reached).toBe(0);
 await toggle.focus();await page.keyboard.press('Tab');
 expect(await page.evaluate(()=>!!document.activeElement.closest('.je-calendar-sidebar-content'))).toBe(false);
 // Asked in the same moment as the press: a movement of a quarter of a second is over when a test comes back to look.
 const moving=await toggle.evaluate(button=>{button.click();return document.querySelector('.je-calendar-sidebar-content').getAnimations().map(({transitionProperty})=>transitionProperty);});
 expect(moving).toContain('max-height');
 await expect.poll(reached).toBeGreaterThan(5);
 await toggle.focus();await page.keyboard.press('Tab');
 expect(await page.evaluate(()=>!!document.activeElement.closest('.je-calendar-sidebar-content'))).toBe(true);
 await toggle.click();await expect.poll(reached).toBe(0);
});
