import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../../helpers/harness.mjs';
function setup(t,config={}){
 const saved=[], renderers=new Map(), changes=new Map();let scans=0;
 const h=createHarness({html:'<div class="card"><div class="cardScalable"><div class="cardImageContainer"></div><div class="je-tag-host"></div></div></div>',JE:{currentSettings:{tags:true},pluginConfig:config,session:{getUserId:()=> 'a',getServerId:()=> 's',onUserChange:(name,fn)=>changes.set(name,fn)},_cacheManager:{register:fn=>saved.push(fn),markDirty(){}},tagPipeline:{tagStripRevision:()=> 'none',registerRenderer:(name,r)=>renderers.set(name,r),getRenderer:name=>renderers.get(name),clearProcessed(){},scheduleScan:()=>scans++}}});
 t.after(()=>h.close());h.load('core/ui-kit.js');h.load('core/tag-renderer-base.js');
 const spec={logPrefix:'test',settingKey:'tags',containerClass:'test-overlay',taggedAttr:'jeTestTagged',styleId:'test-tag-css',buildCss:()=>'.test-overlay{color:red}',position:{userKey:'position',pluginKey:'Position',fallback:'top-right'},cache:{key:'test-v2',legacyPrefix:'oldtest',hotBucket:'test'},pipeline:{render(ctx,el,item){if(item.Id)ctx.setPersistent(item.Id,item);const overlay=h.document.createElement('div');overlay.className='test-overlay';overlay.innerHTML='<span></span>';ctx.commitOverlay(el,overlay);}}};
 return Object.assign(h,{spec,saved,renderers,changes,scans:()=>scans,register:()=>h.JE.core.tagRenderer.register('test',spec),host:h.document.querySelector('.je-tag-host')});
}
test('tag registration preserves enabled contract, hooks and real overlay DOM',t=>{
 const h=setup(t,{TagCacheServerMode:false});const ctx=h.register();h.register();assert.equal(h.saved.length,1);
 const r=h.renderers.get('test');assert.equal(r.isEnabled(),true);r.render(h.host,{});assert.equal(ctx.isTagged(h.host),true);assert.equal(h.host.firstElementChild.dataset.jeCorner,'top-right');
 h.host.firstElementChild.remove();assert.equal(ctx.isTagged(h.host),false,'stale tagged attribute must permit rerender');
 r.render(h.host,{});h.JE.currentSettings.tags=false;h.JE.core.tagRenderer.reinitialize('test',h.spec);
 assert.equal(h.document.querySelector('.test-overlay'),null);assert.equal(h.document.querySelector('.card').dataset.jeTestTagged,undefined);assert.equal(h.scans(),0);
 h.JE.currentSettings.tags=true;h.JE.core.tagRenderer.reinitialize('test',h.spec);assert.equal(h.scans(),1);assert.equal(h.document.querySelectorAll('#test-tag-css').length,1);
});
test('tag position resolves user then administrator then fallback',t=>{
 const h=setup(t,{Position:'bottom-left'});let p=h.JE.core.tagRenderer.resolvePosition('position','Position','top-right');assert.equal(p.pos,'bottom-left');
 h.JE.currentSettings.position='top-right';p=h.JE.core.tagRenderer.resolvePosition('position','Position','bottom-left');assert.equal(p.pos,'top-right');
 delete h.JE.currentSettings.position;delete h.JE.pluginConfig.Position;assert.equal(h.JE.core.tagRenderer.resolvePosition('position','Position','bottom-right').pos,'bottom-right');
});
test('tag cache rejects previous-owner data and clears hot/persistent state on user change',t=>{
 const h=setup(t,{TagCacheServerMode:false});const store=h.window.localStorage;store.setItem('test-v2',JSON.stringify({secret:{owner:'previous'}}));store.setItem('test-v2:identity-owner','s:previous');
 const ctx=h.register();assert.equal(ctx.getPersistent('secret'),undefined);h.renderers.get('test').render(h.host,{Id:'new',timestamp:Date.now()},{stripRevision:'none'});h.saved[0]();assert.ok(store.getItem('test-v2').includes('new'));
 h.changes.get('tag-cache-test')({serverId:'s',userId:'b'});assert.equal(ctx.getPersistent('new'),undefined);assert.equal(ctx.hot.size,0);assert.equal(store.getItem('test-v2'),null);assert.equal(store.getItem('test-v2:identity-owner'),'s:b');
});
test('tag cache honors TTL pruning, legacy cleanup and server clear timestamp',t=>{
 const h=setup(t,{TagCacheServerMode:false,TagsCacheTtlDays:1});const store=h.window.localStorage;
 store.setItem('oldtest-v1','{}');store.setItem('oldtest','{}');store.setItem('oldtestTimestamp','1');store.setItem('test-v2:identity-owner','s:a');store.setItem('test-v2',JSON.stringify({old:{timestamp:0},fresh:{v:1,stripRevision:"none",payload:{timestamp:Date.now()},timestamp:Date.now()}}));
 const ctx=h.register();h.saved[0]();assert.equal(ctx.getPersistent('old'),undefined);assert.ok(ctx.getPersistent('fresh'));
 for(const key of ['oldtest-v1','oldtest','oldtestTimestamp'])assert.equal(store.getItem(key),null,key);
 h.register();assert.ok(ctx.getPersistent('fresh'),'a plain re-register (page reload) keeps the cache');
 h.JE.pluginConfig.ClearLocalStorageTimestamp=Date.now();h.register();assert.equal(ctx.getPersistent('fresh'),undefined);assert.equal(ctx.hot.size,0);
 assert.equal(store.getItem('test-v2'),null);assert.equal(store.getItem('test-v2Timestamp'),String(h.JE.pluginConfig.ClearLocalStorageTimestamp));
});
test('a full store does not keep a tag type off the posters once an administrator had the caches cleared',t=>{
 const h=setup(t,{TagCacheServerMode:false});const ctx=h.register();h.renderers.get('test').render(h.host,{Id:'old',timestamp:Date.now()},{stripRevision:'none'});h.renderers.clear();
 h.window.Storage.prototype.setItem=()=>{throw new h.window.DOMException('full','QuotaExceededError');};
 h.JE.pluginConfig.ClearLocalStorageTimestamp=Date.now();h.register();
 assert.ok(h.renderers.has('test'));assert.equal(ctx.getPersistent('old'),undefined);assert.equal(ctx.hot.size,0,'nothing of before the clear is shown');
});
test('legacy sweep keeps the current cache, timestamp and owner keys when they share the legacy stem',t=>{
 // Language tags: current "…languageTagsCache-v2" starts with the legacy "…languageTagsCache-" stem.
 // A past server clear (timestamp 1000) is already applied; sweeping its "…-v2Timestamp" key would re-apply it on every reload.
 const h=setup(t,{TagCacheServerMode:false,ClearLocalStorageTimestamp:1000});h.spec.cache={key:'JellyfinEnhanced-languageTagsCache-v2',legacyPrefix:['JellyfinEnhanced-languageTagsCache','languageTagsCache'],hotBucket:'language'};
 const store=h.window.localStorage;store.setItem('JellyfinEnhanced-languageTagsCache','{}');store.setItem('languageTagsCache-x','{}');
 const ctx=h.register();h.renderers.get('test').render(h.host,{Id:'fresh',timestamp:Date.now()},{stripRevision:'none'});h.saved[0]();
 assert.equal(store.getItem('JellyfinEnhanced-languageTagsCache'),null);assert.equal(store.getItem('languageTagsCache-x'),null);
 assert.equal(store.getItem('JellyfinEnhanced-languageTagsCache-v2:identity-owner'),'s:a');
 assert.equal(store.getItem('JellyfinEnhanced-languageTagsCache-v2Timestamp'),'1000');
 h.register();assert.ok(ctx.getPersistent('fresh'),'reload must not drop the language cache');
 assert.ok(store.getItem('JellyfinEnhanced-languageTagsCache-v2').includes('fresh'));
 assert.equal(store.getItem('JellyfinEnhanced-languageTagsCache-v2:identity-owner'),'s:a');
 assert.equal(store.getItem('JellyfinEnhanced-languageTagsCache-v2Timestamp'),'1000');
});
test('tag search/admin exclusions apply to sibling render hosts',t=>{
 const h=setup(t,{DisableTagsOnSearchPage:true});const ctx=h.register();assert.equal(ctx.shouldIgnore(h.host),false);
 const section=h.document.createElement('section');section.id='searchPage';h.document.body.append(section);section.append(h.document.querySelector('.card'));assert.equal(ctx.shouldIgnore(h.host),true);
 section.id='pluginsPage';assert.equal(ctx.shouldIgnore(h.host),true);
});
test('empty tag overlays are not committed or marked',t=>{
 const h=setup(t);const ctx=h.register();assert.equal(ctx.commitOverlay(h.host,h.document.createElement('div')),false);assert.equal(ctx.isTagged(h.host),false);
});
test('corner stacking separates top and bottom overlays and clears stale transforms',t=>{
 const h=setup(t);for(const corner of ['top-right','bottom-left'])for(let i=0;i<2;i++){const el=h.document.createElement('div');el.dataset.jeCorner=corner;el.getBoundingClientRect=()=>({top:10,bottom:30,height:20});h.host.append(el);}
 h.JE.core.tagRenderer.applyCornerStacking(h.host);assert.equal(h.host.children[1].style.transform,'translateY(24px)');assert.equal(h.host.children[3].style.transform,'translateY(-24px)');
 h.host.children[0].remove();h.JE.core.tagRenderer.applyCornerStacking(h.host);assert.equal(h.host.children[0].style.transform,'');
});
test('without the layout controller, overlays that land in one corner are stacked in the next frame, and again when one goes',t=>{
 const h=setup(t);const ctxs=['one','two'].map(name=>h.JE.core.tagRenderer.register(name,{...h.spec,containerClass:`${name}-overlay`,taggedAttr:`je${name}Tagged`,cache:undefined}));
 const frames=[];h.window.requestAnimationFrame=fn=>frames.push(fn);let measured=0;
 const overlays=ctxs.map((ctx,i)=>{const el=h.document.createElement('div');el.className=`${['one','two'][i]}-overlay`;el.innerHTML='<span></span>';el.getBoundingClientRect=()=>{measured++;return {top:10,bottom:30,height:20};};assert.equal(ctx.commitOverlay(h.host,el),true);return el;});
 assert.equal(frames.length,1,'one pass for every overlay of the frame');assert.equal(measured,0);
 frames.shift()();assert.equal(overlays[1].style.transform,'translateY(24px)');
 ctxs[0].removeExistingOverlay(h.host);frames.shift()();assert.equal(overlays[1].style.transform,'');
});
test('corrupt same-owner tag cache recovers without preventing renderer registration',t=>{
 const h=setup(t,{TagCacheServerMode:false});h.window.localStorage.setItem('test-v2:identity-owner','s:a');h.window.localStorage.setItem('test-v2','{broken');
 const ctx=h.register();assert.equal(ctx.getPersistent('anything'),undefined);assert.ok(h.renderers.get('test'));
});
