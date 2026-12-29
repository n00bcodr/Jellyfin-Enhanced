// Real Chromium journeys for the chrome slice's user-visible controls, on the emitted scripts.
const {test,expect,openPage,runScripts,sharedRuntime}=require('./helpers/shared-page.cjs');
const {controlTime,fastForward}=require('./helpers/fast-forward.cjs');
const path=require('node:path');
const root=path.resolve(process.env.CHROME_JS||path.join(__dirname,'../../Jellyfin.Plugin.JellyfinEnhanced/js'));
// The bundled font: whether the header's buttons fit depends on the width of the title beside them, and sans-serif is another font on each machine.
const open=async(page,html,hash='')=>{await openPage(page,html,{hash,head:`<style>@font-face{font-family:Fixture;src:url(/tests/browser/fonts/LiberationSans-Regular.ttf)}@font-face{font-family:Fixture;src:url(/tests/browser/fonts/LiberationSans-Bold.ttf);font-weight:700}
 body{margin:0;font-family:Fixture;background:#101010;color:#eee}
 .headerTop{display:flex;align-items:center;height:56px;padding:0 8px;background:#202020}.headerLeft{flex-grow:1;display:flex;align-items:center}
 .headerRight{display:flex;align-items:center}.headerButton{width:40px;height:40px;margin:0 2px;border:0;background:#333;color:#fff}</style>`});
 await page.evaluate(()=>Promise.all(['16px Fixture','700 16px Fixture'].map(font=>document.fonts.load(font))));};
const english=require('../../Jellyfin.Plugin.JellyfinEnhanced/js/locales/en.json');
const header='<div class="skinHeader"><div class="headerTop"><div class="headerLeft"><h3 class="pageTitle">Home</h3></div><div class="headerRight"><button class="headerButton" id="native-user">U</button></div></div></div>';

async function bridge(page,{admin=true,sessions=[]}={}){
 const texts=Object.fromEntries(Object.entries(english).filter(([key])=>/^(active_streams|activity_section|common_)/.test(key)));
 await page.evaluate(({admin,sessions,texts})=>{
  let epoch=1,user='admin-a';const resets=new Map();window.posts=[];window.reads=0;
  window.ApiClient={getCurrentUserId:()=>user,serverId:()=>'server-a',getImageUrl:id=>'data:image/gif;base64,R0lGODlhAQABAAAAACw=',getUrl:p=>'/'+p};
  window.signIn=(next)=>{user=next;};
  window.JellyfinEnhanced={t:(k,p)=>(texts[k]??k).replace(/\{(\w+)\}/g,(all,name)=>p?.[name]??all),pluginConfig:{ActiveStreamsEnabled:true},
   session:{getUserId:()=>user,getEpoch:()=>epoch,isCurrent:e=>e===epoch,onUserChange:(n,f)=>{resets.set(n,f);return()=>resets.delete(n);}},
   helpers:{isAdmin:()=>admin,getHeaderRightContainer:()=>document.querySelector('.headerRight'),getHeaderButtonTray:()=>window.JellyfinEnhanced.headerActions.getTray(),
    getHeaderBottom:()=>document.querySelector('.headerTop').getBoundingClientRect().bottom,onBodyMutation:()=>({unsubscribe(){}}),
    addCSS:(id,css)=>{if(document.getElementById(id))return;const s=document.createElement('style');s.id=id;s.textContent=css;document.head.appendChild(s);}},
   core:{api:{plugin:async(p,o)=>{if(p.endsWith('broadcast')){window.posts.push(o.body);return {sent:1,skipped:0,errors:[]};}window.reads++;return sessions;}},
    lifecycle:{register:()=>{const r=[];return{track:x=>(r.push(x),x),teardown:()=>r.splice(0).forEach(f=>f())};}},navigation:{onNavigate:()=>()=>{}}}};
  window.changeUser=()=>{epoch++;resets.forEach(f=>f());};
 },{admin,sessions,texts});
}

// It sets the phone's width itself.
test('header More menu collapses JE actions on a phone width, forwards to originals and expands on desktop',{ tag: '@desktop-only' },async({page})=>{
 await page.setViewportSize({width:420,height:800});
 await open(page,header,'#/home');
 await bridge(page);
 await runScripts(page,[...sharedRuntime(),path.join(root,'enhanced/header-actions.js')]);
 await page.evaluate(()=>{const tray=window.JellyfinEnhanced.headerActions.getTray();
  for(const id of ['randomItemButton','calendar','requests','bookmarks','downloads','activity','catchup']){const b=document.createElement('button');b.id=id;b.className='headerButton';b.title=id+' title';b.textContent=id[0];b.onclick=()=>{window.clicked=id;};tray.appendChild(b);}});
 const launcher=page.locator('#je-header-launcher');
 await expect(launcher).toBeVisible();
 await expect(page.locator('#randomItemButton')).toBeVisible();
 const row=await page.locator('.headerTop').boundingBox();const tray=await page.locator('#je-header-buttons-group').boundingBox();
 expect(tray.x+tray.width).toBeLessThanOrEqual(row.x+row.width+0.5);
 await launcher.click();
 const dialog=page.getByRole('dialog',{name:'More from JE'});
 await expect(dialog).toBeVisible();
 const box=await dialog.boundingBox();expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(420);
 if(process.env.JE_BROWSER_SHOTS)await page.screenshot({path:test.info().outputPath('header-more-phone.png')});
 await expect(dialog.getByRole('button')).toHaveText(['close','aactivity title','ccatchup title']);
 await dialog.getByRole('button',{name:'activity title'}).focus();await page.keyboard.press('ArrowDown');
 await expect(dialog.getByRole('button',{name:'catchup title'})).toBeFocused();
 await dialog.getByRole('button',{name:'activity title'}).click();
 await expect.poll(()=>page.evaluate(()=>window.clicked)).toBe('activity');
 await expect(dialog).toBeHidden();
 await page.setViewportSize({width:1280,height:800});
 await expect(launcher).toBeHidden();
 for(const id of ['calendar','requests','bookmarks','catchup'])await expect(page.locator('#'+id)).toBeVisible();
 await page.evaluate(()=>window.changeUser());
 // The next account starts with an empty tray (only More); the previous account's actions are gone.
 for(const id of ['randomItemButton','calendar','requests','bookmarks','downloads','activity','catchup'])await expect(page.locator('#'+id)).toHaveCount(0);
 expect(await page.evaluate(()=>[...document.querySelectorAll('#je-header-buttons-group > *')].map(e=>e.id).filter(id=>id!=='je-header-launcher'))).toEqual([]);
 await expect(page.locator('#native-user')).toBeVisible();
});

// It sets the phone's width itself.
test('the page behind the open More menu is out of reach until it closes',{ tag: '@desktop-only' },async({page})=>{
 await page.setViewportSize({width:420,height:800});
 await open(page,header+'<main style="height:3000px"><button id="poster" onclick="window.presses=(window.presses??0)+1" style="position:fixed;left:20px;top:600px;width:200px;height:100px">Poster</button></main>','#/home');
 await bridge(page);
 await runScripts(page,[...sharedRuntime(),path.join(root,'enhanced/header-actions.js')]);
 await page.evaluate(()=>{const tray=window.JellyfinEnhanced.headerActions.getTray();
  for(const id of ['randomItemButton','calendar','requests','bookmarks','downloads','activity','catchup']){const b=document.createElement('button');b.id=id;b.className='headerButton';b.title=id+' title';b.textContent=id[0];tray.appendChild(b);}});
 const launcher=page.locator('#je-header-launcher'),dialog=page.getByRole('dialog',{name:'More from JE'}),close=dialog.locator('.je-launcher-close');
 const isClosed=async()=>{await expect(dialog).toBeHidden();await expect(launcher).toBeFocused();await expect(page.locator('body > [aria-hidden], #je-launcher-sheet')).toHaveCount(0);};
 await launcher.click();
 await expect(close).toBeFocused();
 expect(await page.locator('#je-header-launcher-panel').evaluate(panel=>panel.matches(':modal'))).toBe(false);
 await expect(page.getByRole('button',{name:'Poster'})).toHaveCount(0);
 await expect(page.locator('#je-launcher-sheet')).toHaveCSS('background-color','rgba(0, 0, 0, 0.35)');
 await page.evaluate(()=>document.getElementById('poster').focus());
 await expect(close).toBeFocused();
 await page.keyboard.press('Shift+Tab');await expect(dialog.getByRole('button',{name:'catchup title'})).toBeFocused();
 await page.keyboard.press('Tab');await expect(close).toBeFocused();
 await page.keyboard.press('Tab');await expect(dialog.getByRole('button',{name:'activity title'})).toBeFocused();
 // A script's click goes through, as past a modal dialog of the browser: JE's keys open the search that way.
 await page.evaluate(()=>document.getElementById('poster').click());
 expect(await page.evaluate(()=>window.presses)).toBe(1);
 await expect(dialog).toBeVisible();
 await page.mouse.click(100,650);
 await isClosed();
 expect(await page.evaluate(()=>window.presses)).toBe(1);
 await page.mouse.click(100,650);
 expect(await page.evaluate(()=>window.presses)).toBe(2);
 await launcher.click();await page.keyboard.press('Escape');
 await isClosed();
});

// It sets the widths itself.
test('on a page of JE\'s a phone keeps search, More and the user menu on the screen, a wide screen its library links',{ tag: '@desktop-only' },async({page})=>{
 const link=(href,text)=>`<a class="MuiButton-root" href="${href}" style="display:inline-flex;flex-shrink:0;padding:6px 8px">${text}</a>`;
 const icon=label=>`<button class="MuiIconButton-root" aria-label="${label}" style="width:46px;height:46px;flex-shrink:0;padding:0">x</button>`;
 // Jellyfin 12's header on an address its phone menu does not know: no menu button, the links of a wide screen.
 await open(page,`<header class="MuiAppBar-root"><div class="MuiToolbar-root" style="display:flex;align-items:center">
  <div class="MuiStack-root" style="display:flex">${link('#/','The Living Room Server')}${link('#/home?tab=1','Favorites')}${link('#/movies','Movies and films')}${link('#/tv','Television shows')}<button class="MuiButton-root" style="flex-shrink:0">More</button></div>
  <div class="MuiBox-root headerRight" style="display:flex;flex-grow:1;justify-content:flex-end">${icon('SyncPlay')}${icon('Search')}</div>
  <div class="MuiBox-root">${icon('User Menu')}</div></div></header>`,'#/bookmarks');
 await bridge(page);
 await page.setViewportSize({width:360,height:740});
 await runScripts(page,[...sharedRuntime(),path.join(root,'enhanced/header-actions.js')]);
 const inside=async name=>{const box=await page.getByRole('button',{name}).boundingBox();return !!box&&box.x>=0&&box.x+box.width<=360.5;};
 // Before any header button of JE's is there, and with them.
 for(const name of ['SyncPlay','Search','User Menu'])expect(await inside(name),name).toBe(true);
 await page.evaluate(()=>{const tray=window.JellyfinEnhanced.headerActions.getTray();
  for(const id of ['randomItemButton','calendar','requests','bookmarks']){const b=document.createElement('button');b.id=id;b.className='headerButton';b.title=id+' title';b.textContent=id[0];tray.appendChild(b);}});
 await expect(page.locator('#je-header-launcher')).toBeVisible();
 for(const name of ['More from JE','SyncPlay','Search','User Menu'])expect(await inside(name),name).toBe(true);
 await expect(page.getByRole('link',{name:'The Living Room Server'})).toBeVisible();
 await expect(page.getByRole('link',{name:'Favorites'})).toBeHidden();
 await page.setViewportSize({width:1280,height:800});
 for(const name of ['The Living Room Server','Favorites','Movies and films','Television shows'])await expect(page.getByRole('link',{name})).toBeVisible();
});

// Jellyfin 12's header on a phone, with the sizes of its own style sheet, over Home's posters. It sets the width itself.
const phoneHeader=(links,signedIn=false,buttons=1)=>`<style>
  .MuiAppBar-root .MuiToolbar-root{display:flex;flex-wrap:wrap;align-items:center;min-height:48px;padding:0 14px}
  .MuiStack-root{display:flex}
  .MuiButton-root{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;min-width:64px;padding:8px 11px;font:500 14.4px/25.2px sans-serif;color:inherit;text-decoration:none;vertical-align:middle}
  .MuiButton-startIcon{display:inherit;margin:0 8px 0 -4px}.MuiButton-startIcon>:first-child{font-size:22px}
  .MuiIconButton-root{width:46px;height:46px;flex:0 0 auto;padding:0;border:0;background:none;color:inherit}
  .posters{display:grid;grid-template-columns:1fr 1fr;gap:8px}.posters div{height:240px;background:#357}</style>
 <header class="MuiAppBar-root"><div class="MuiToolbar-root">
  <div class="MuiStack-root"><a class="MuiButton-root" href="#/"><span class="MuiButton-startIcon"><img alt="" style="max-height:1.25em;max-width:1.25em" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='192' height='192'/%3E"></span>The Living Room Server</a>${links}</div>
  <div class="MuiBox-root headerRight" style="display:flex;flex-grow:1;justify-content:flex-end">${'<button class="MuiIconButton-root" aria-label="Search">x</button>'.repeat(buttons)}</div>
  ${signedIn?'<div class="MuiBox-root"><button class="MuiIconButton-root" aria-controls="app-user-menu" style="width:40px"><div class="MuiAvatar-root">U</div></button></div>':''}</div></header>
 <main><div class="posters">${'<div></div>'.repeat(8)}</div></main>`;
const places=page=>page.evaluate(()=>['main','.MuiToolbar-root','.headerRight','a[href="#/"]'].map(name=>{const {x,y,width,height}=document.querySelector(name).getBoundingClientRect();return [name,x,y,width,height];}));

test('while a phone signs in, JE leaves the header and Home under it where they are',{ tag: '@desktop-only' },async({page})=>{
 await page.setViewportSize({width:412,height:915});
 await open(page,phoneHeader(''),'#/home');
 await page.locator('img').evaluate(image=>image.decode());
 await bridge(page);
 const before=await places(page);
 await runScripts(page,[...sharedRuntime(),path.join(root,'enhanced/header-actions.js')]);
 await page.evaluate(()=>new Promise(done=>{requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(done,0)));}));
 expect(await places(page)).toEqual(before);
});

test('a long server\'s name gives way in one line while a phone signs in, before JE\'s buttons are there and beside them',{ tag: '@desktop-only' },async({page})=>{
 await page.setViewportSize({width:360,height:740});
 await open(page,phoneHeader('',false,3),'#/home');
 await page.locator('img').evaluate(image=>image.decode());
 // Jellyfin's own box of buttons is no place for JE's before the user menu is there: JE makes one of its own.
 await page.locator('.headerRight').evaluate(box=>{box.classList.remove('headerRight');box.parentElement.insertAdjacentHTML('beforeend','<div class="headerRight" data-je-header-fallback style="display:flex;justify-content:flex-end"></div>');});
 await bridge(page);
 const top=()=>page.evaluate(()=>[document.querySelector('.MuiToolbar-root').getBoundingClientRect().height,document.querySelector('main').getBoundingClientRect().y]);
 expect((await top())[0]).toBeGreaterThan(80);
 await runScripts(page,[...sharedRuntime(),path.join(root,'enhanced/header-actions.js')]);
 expect(await top()).toEqual([48,48]);
 await page.evaluate(()=>{const b=document.createElement('button');b.id='randomItemButton';b.className='headerButton';b.style.cssText='width:48px;height:48px;margin:0';window.JellyfinEnhanced.headerActions.getTray().appendChild(b);});
 // There is room for one of JE's buttons: More, with the button in it.
 const more=page.locator('#je-header-launcher');
 await expect(more).toBeVisible();
 expect(await top()).toEqual([48,48]);
 const last=await more.boundingBox(),search=await page.getByRole('button',{name:'Search'}).last().boundingBox();
 expect(last.x).toBeGreaterThanOrEqual(search.x+search.width);
 expect(last.x+last.width).toBeLessThanOrEqual(360);
});

test('another plugin\'s part beside the user menu does not push that off a phone\'s screen',{ tag: '@desktop-only' },async({page})=>{
 await page.setViewportSize({width:360,height:740});
 await open(page,phoneHeader('',true,3),'#/bookmarks');
 // Something foreign before the user menu: JE's buttons stand in a box of JE's own here too, and that one gives way.
 await page.locator('.headerRight').evaluate(box=>{box.classList.remove('headerRight');box.insertAdjacentHTML('afterend','<div class="headerRight" data-je-header-fallback style="display:flex;justify-content:flex-end"></div><div style="flex:0 0 auto;width:120px">x</div>');});
 await bridge(page);
 await runScripts(page,[...sharedRuntime(),path.join(root,'enhanced/header-actions.js')]);
 await page.evaluate(()=>{const b=document.createElement('button');b.id='randomItemButton';b.className='headerButton';b.style.cssText='width:48px;height:48px;margin:0';window.JellyfinEnhanced.headerActions.getTray().appendChild(b);});
 await expect(page.locator('#je-header-launcher')).toBeVisible();
 const menu=await page.locator('[aria-controls="app-user-menu"]').boundingBox();
 expect(menu.x+menu.width).toBeLessThanOrEqual(346);
});

test('on a page of JE\'s a phone\'s header has one height, before the library links are there and with them',{ tag: '@desktop-only' },async({page})=>{
 await page.setViewportSize({width:360,height:740});
 await open(page,phoneHeader('',true,3),'#/bookmarks');
 await page.locator('img').evaluate(image=>image.decode());
 await bridge(page);
 const name=page.getByRole('link',{name:'The Living Room Server'});
 const places=async()=>[(await page.locator('.MuiToolbar-root').boundingBox()).height,(await name.boundingBox()).width];
 await runScripts(page,[...sharedRuntime(),path.join(root,'enhanced/header-actions.js')]);
 const alone=await places();
 expect(alone[0]).toBe(48);
 await page.evaluate(()=>document.querySelector('.MuiStack-root').insertAdjacentHTML('beforeend','<a class="MuiButton-root" href="#/movies">Movies</a>'));
 await expect(page.getByRole('link',{name:'Movies'})).toBeHidden();
 expect(await places()).toEqual(alone);
});

// The panel has one phone rule (its width up to 400 px), which nothing here looks at.
test('active streams panel shows sessions to an admin, broadcasts, and refuses after an unannounced account change',{ tag: '@desktop-only' },async({page})=>{
 await page.setViewportSize({width:1280,height:800});
 await open(page,header,'#/home');
 const session={UserId:'u2',UserName:'Viewer',Client:'Web',DeviceName:'Chrome',RemoteEndPoint:'10.0.0.5',NowPlayingItem:{Id:'m',Name:'Movie <b>x</b>',RunTimeTicks:600000000,ProductionYear:2020},PlayState:{IsPaused:false,PositionTicks:300000000,PlayMethod:'DirectPlay'}};
 await bridge(page,{sessions:[session]});
 await runScripts(page,[...sharedRuntime(),path.join(root,'enhanced/header-actions.js'),path.join(root,'extras/active-streams.js')]);
 await page.evaluate(()=>window.JellyfinEnhanced.activeStreams.initialize());
 const counter=page.locator('#je-active-streams');
 await expect(counter).toBeVisible();await expect(counter).toHaveAttribute('title','1 Active Stream');
 await counter.click();
 const panel=page.locator('#je-active-streams-panel');
 await expect(panel).toBeVisible();
 await expect(panel.locator('.je-as-card-title-link')).toHaveText('Movie <b>x</b>');
 await expect(panel).toContainText('10.0.0.5');
 const hb=await page.locator('.headerTop').boundingBox();expect(await panel.evaluate(el=>parseFloat(el.style.top))).toBeGreaterThanOrEqual(hb.y+hb.height);
 await panel.getByRole('button',{name:'Broadcast message to all sessions'}).click();
 await expect(panel.locator('.je-as-broadcast-timeout-row')).toHaveCSS('display','flex');
 await panel.locator('.je-as-broadcast-textarea').fill('Restart soon');
 if(process.env.JE_BROWSER_SHOTS)await page.screenshot({path:test.info().outputPath('active-streams-admin.png')});
 await panel.getByRole('button',{name:'Send'}).click();
 await expect(panel.locator('.je-as-broadcast-result')).toHaveText('Sent to 1 of 1 sessions');
 expect(await page.evaluate(()=>window.posts)).toEqual([{header:null,text:'Restart soon',timeoutMs:10000}]);
 await panel.locator('.je-as-broadcast-cancel').click();
 await panel.getByRole('button',{name:'Broadcast message to all sessions'}).click();
 await panel.locator('.je-as-broadcast-textarea').fill('Second');
 await page.evaluate(()=>window.signIn('viewer-b'));
 await panel.getByRole('button',{name:'Send'}).click();
 await expect(page.locator('#je-active-streams-panel')).toHaveCount(0);
 expect((await page.evaluate(()=>window.posts)).length).toBe(1);
 await page.keyboard.press('Escape');
 await page.mouse.click(5,700);
});

// The splash has no phone rule. Firefox: its only run of the splash screen.
test('splash covers the page, then gives way to the UI exactly once',{ tag: '@desktop-only' },async({page})=>{
 await open(page,'<div id="app"></div>');
 await controlTime(page);
 await page.evaluate(()=>{window.JellyfinEnhanced={pluginConfig:{EnableCustomSplashScreen:true,SplashScreenImageUrl:'data:image/gif;base64,R0lGODlhAQABAAAAACw='}};});
 await runScripts(page,[path.join(root,'others/splashscreen.js')]);
 await page.evaluate(()=>window.JellyfinEnhanced.initializeSplashScreen());
 const splash=page.locator('.je-loading');
 await expect(splash).toBeVisible();
 const box=await splash.boundingBox();const vp=page.viewportSize();expect(box.width).toBe(vp.width);expect(box.height).toBe(vp.height);
 await page.evaluate(()=>{const m=document.createElement('div');m.className='page mainAnimatedPage';m.dataset.role='page';m.innerHTML='<h1>Film</h1>';document.body.appendChild(m);});
 await fastForward(page,3000);await expect(splash).toHaveCount(0);
 await page.evaluate(()=>{window.JellyfinEnhanced.initializeSplashScreen();window.JellyfinEnhanced.hideSplashScreen();});
 await fastForward(page,5000);
 await expect(page.locator('.je-loading')).toHaveCount(0);
});
