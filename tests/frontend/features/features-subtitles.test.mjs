import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHarness, plain} from '../helpers/harness.mjs';
function setup(t,html=''){
  let callback;let subscriptions=0;let releases=0;
  const h=createHarness({html,JE:{currentSettings:{},helpers:{onBodyMutation:(id,fn)=>{callback=fn;subscriptions++;return {unsubscribe(){releases++;}};}}}});
  t.after(()=>h.close());h.load('enhanced/player/subtitles.js');
  return {...h, mutate:node=>callback([{addedNodes:[node]}]),counts:()=>({subscriptions,releases})};
}
for(const [color,expected] of [['transparent',{swatch:'#ffffff',alphaValue:0}],['#123456',{swatch:'#123456',alphaValue:255}],['#12345680',{swatch:'#123456',alphaValue:128}],[null,{swatch:'#ffffff',alphaValue:10}],['bad',{swatch:'#ffffff',alphaValue:10}]]){
  test(`subtitle color decoding ${color}`,t=>{const h=setup(t);assert.deepEqual(plain(h.JE.decodeSubtitleColor(color,{fallbackSwatch:'#ffffff',fallbackAlphaValue:10})),expected);});
}
test('subtitle effects fall back to Auto for stale selections and honor explicit None',t=>{
  const h=setup(t);
  assert.notEqual(h.JE.getSubtitleTextShadow('transparent',999),'none');
  assert.equal(h.JE.getSubtitleTextShadow('#000000ff',999),'none');
  assert.equal(h.JE.getSubtitleTextShadow('transparent',1),'none');
  assert.match(h.JE.getSubtitleTextShadow('transparent',3),/#000/);
});
test('subtitle styling covers primary/secondary tracks and restores exact native styles when disabled',t=>{
  const h=setup(t,'<video></video><div class="videoSubtitles" style="left: 10%;"><div class="videoSubtitlesInner" style="color: red; margin-bottom: 4px;">Primary</div><div class="videoSecondarySubtitlesInner" style="margin-bottom: 8px;">Secondary</div></div><div id="untouched" class="videoSubtitlesInner" style="font-style: italic;"></div>');
  const untouched=h.document.getElementById('untouched');untouched.remove();
  const elements=[...h.document.querySelectorAll('.videoSubtitles,.videoSubtitlesInner,.videoSecondarySubtitlesInner')];
  const originals=elements.map(e=>e.getAttribute('style'));
  h.JE.applySavedStylesWhenReady();
  assert.equal(elements[0].style.bottom,'5%');
  assert.equal(elements[1].style.marginBottom,'0px');
  assert.equal(elements[2].style.marginBottom,'8px');
  assert.equal(elements[1].style.getPropertyPriority('color'),'important');
  h.JE.applySavedStylesWhenReady();
  assert.deepEqual(h.counts(),{subscriptions:2,releases:1});
  h.document.body.append(untouched);
  h.JE.currentSettings.disableCustomSubtitleStyles=true;
  h.JE.applySavedStylesWhenReady();
  assert.deepEqual(elements.map(e=>e.getAttribute('style')),originals);
  assert.equal(untouched.getAttribute('style'),'font-style: italic;');
  assert.deepEqual(h.counts(),{subscriptions:2,releases:2});
});
test('the selected preset decides the colors until the user picks their own',t=>{
  const h=setup(t,'<video></video><div class="videoSubtitles"><div class="videoSubtitlesInner">Cue</div></div>');
  const cue=h.document.querySelector('.videoSubtitlesInner');
  // What a new user gets from the administrator's Default Subtitle Style: only the index.
  Object.assign(h.JE.currentSettings,{selectedStylePresetIndex:3,customSubtitleTextColor:'#FFFFFFFF',customSubtitleBgColor:'#00000000',usingCustomColors:false});
  h.JE.applySavedStylesWhenReady();
  assert.equal(cue.style.color,'rgb(255, 255, 0)');
  // "Apply to all users" over an earlier preset choice.
  Object.assign(h.JE.currentSettings,{selectedStylePresetIndex:5,customSubtitleTextColor:'#FFFF00FF',customSubtitleBgColor:'#000000B2'});
  h.JE.applySavedStylesWhenReady();
  assert.equal(cue.style.color,'rgb(0, 0, 0)');
  // The user's own colors win.
  Object.assign(h.JE.currentSettings,{usingCustomColors:true,customSubtitleTextColor:'#FF0000FF'});
  h.JE.applySavedStylesWhenReady();
  assert.equal(cue.style.color,'rgb(255, 0, 0)');
  // An index no preset has keeps the stored colors.
  Object.assign(h.JE.currentSettings,{usingCustomColors:false,selectedStylePresetIndex:99});
  assert.deepEqual(plain(h.JE.getSubtitleColors()),{textColor:'#FF0000FF',bgColor:'#000000B2'});
});
test('new subtitle nodes inherit chosen style and leaving playback releases observer',t=>{
  const h=setup(t,'<video></video>');
  h.JE.applySubtitleStyles('#ffff00','transparent',1.8,'sans-serif','none');
  const container=h.document.createElement('div');container.className='videoSubtitles';container.innerHTML='<div class="videoSecondarySubtitlesInner">Late cue</div>';
  h.document.body.append(container);h.mutate(container);
  assert.equal(container.firstChild.style.fontSize,'1.8vw');
  assert.equal(container.style.left,'50%');
  h.document.querySelector('video').remove();h.JE.applySavedStylesWhenReady();
  assert.deepEqual(h.counts(),{subscriptions:1,releases:1});
});

// The subscriber over the real shared body observer, so each flush carries real MutationRecords.
// `hash` is the route the page starts on; JE.isVideoPage reads it as ui-entry-points.js does.
function setupLive(t,{html='',hash='#/video?id=a'}={}){
  const h=createHarness({html,url:`http://jellyfin.test/web/index.html${hash}`,JE:{currentSettings:{}}});
  t.after(()=>h.close());
  h.load('core/dom-observer.js');
  h.JE.helpers={onBodyMutation:(id,fn,options)=>h.JE.core.dom.onBodyMutation(id,fn,options)};
  h.JE.isVideoPage=()=>h.window.location.hash.startsWith('#/video');
  h.load('enhanced/player/subtitles.js');
  // Let the observer queue its after-paint flush, then wait for that flush to run.
  const flush=async()=>{await new Promise(r=>setTimeout(r,0));await new Promise(r=>h.JE.core.dom.afterNextPaint(r));};
  const go=async hash=>{h.window.location.hash=hash;await flush();};
  // Records every subtree query for the subtitle selectors, the scan this module runs per added element.
  const scans=[];const proto=h.window.Element.prototype;
  for(const name of ['querySelector','querySelectorAll']){const original=proto[name];proto[name]=function(selector){if(/videoSubtitles|videoSecondarySubtitles/.test(selector))scans.push(selector);return original.call(this,selector);};}
  return {...h,flush,go,scans};
}
/** A player as jellyfin-web 10.11/12 builds it: the container goes into <body> first, holding only the <video>. */
const player=h=>{const dlg=h.document.createElement('div');dlg.className='videoPlayerContainer';dlg.innerHTML='<video class="htmlvideoplayer"></video>';h.document.body.insertBefore(dlg,h.document.body.firstChild);return dlg;};
/** renderSubtitlesWithCustomElement: a new .videoSubtitles with its cue box, appended to the <video>'s parent. */
const addPrimary=(h,dlg)=>{const box=h.document.createElement('div');box.className='videoSubtitles';const inner=h.document.createElement('div');inner.className='videoSubtitlesInner';box.appendChild(inner);dlg.querySelector('video').parentNode.appendChild(box);return inner;};
/** The secondary track's cue box, inserted into the existing .videoSubtitles. */
const addSecondary=h=>{const inner=h.document.createElement('div');inner.className='videoSecondarySubtitlesInner';h.document.querySelector('.videoSubtitles').appendChild(inner);return inner;};
const pageBuild=(h,cards=40)=>{const page=h.document.createElement('div');page.className='page libraryPage';page.innerHTML=`<div class="itemsContainer">${'<div class="card"><div class="cardBox"><div class="cardScalable"><div class="cardImageContainer"></div></div><div class="cardText">t</div></div></div>'.repeat(cards)}</div>`;h.document.body.append(page);return page;};

test('a theme video off the video page still gets the chosen subtitle style, position and secondary track',async t=>{
  const h=setupLive(t,{hash:'#/details?id=a'});
  const dlg=player(h);await h.flush();
  h.JE.applySubtitleStyles('#ffff00','transparent',1.8,'sans-serif','none');
  const primary=addPrimary(h,dlg);await h.flush();
  assert.equal(primary.style.fontSize,'1.8vw');assert.equal(primary.style.getPropertyPriority('color'),'important');
  assert.equal(h.document.querySelector('.videoSubtitles').style.left,'50%');
  const secondary=addSecondary(h);await h.flush();
  assert.equal(secondary.style.fontSize,'1.8vw');
  // A later primary track reuses the container jellyfin-web left in place.
  primary.remove();await h.flush();
  const again=h.document.createElement('div');again.className='videoSubtitlesInner';h.document.querySelector('.videoSubtitles').appendChild(again);await h.flush();
  assert.equal(again.style.fontSize,'1.8vw');
  // A cue box added straight into the page is a player element too.
  const loose=h.document.createElement('div');loose.className='videoSubtitlesInner';h.document.body.append(loose);await h.flush();
  assert.equal(loose.style.fontSize,'1.8vw');
});

test('a player container that arrives with its subtitles already inside is styled off the video page',async t=>{
  const h=setupLive(t,{hash:'#/details?id=a'});
  h.JE.applySubtitleStyles('#ffff00','transparent',1.2,'sans-serif','none');
  const dlg=h.document.createElement('div');dlg.className='videoPlayerContainer';dlg.innerHTML='<video></video><div class="videoSubtitles"><div class="videoSubtitlesInner"></div></div>';
  h.document.body.prepend(dlg);await h.flush();
  assert.equal(dlg.querySelector('.videoSubtitlesInner').style.fontSize,'1.2vw');
  assert.equal(dlg.querySelector('.videoSubtitles').style.left,'50%');
});

test('on the video page every added element is still searched for subtitles',async t=>{
  const h=setupLive(t,{html:'<video></video>'});
  h.JE.applySavedStylesWhenReady();
  const wrapper=h.document.createElement('div');wrapper.innerHTML='<div class="videoSubtitles"><div class="videoSubtitlesInner"></div></div>';
  h.document.body.append(wrapper);await h.flush();
  assert.equal(wrapper.querySelector('.videoSubtitlesInner').style.fontSize,'1.2vw');
  assert.equal(wrapper.querySelector('.videoSubtitles').style.bottom,'5%');
  h.scans.length=0;pageBuild(h);await h.flush();
  assert.ok(h.scans.length>0,'page builds on the video page are scanned as before');
});

test('after leaving playback the subscriber stays but page builds elsewhere are not scanned',async t=>{
  const h=setupLive(t);
  const dlg=player(h);h.JE.applySavedStylesWhenReady();
  const before=h.JE.core.dom.getBodySubscriberCount();
  addPrimary(h,dlg);await h.flush();
  // Back: the route changes first, then jellyfin-web tears the player down.
  await h.go('#/home');dlg.remove();await h.flush();
  h.scans.length=0;
  const page=pageBuild(h,120);await h.flush();
  assert.deepEqual(h.scans,[],'no subtree walk for a page build off the video page');
  assert.equal(page.querySelectorAll('[data-je-subtitle-styled]').length,0);
  assert.equal(h.JE.core.dom.getBodySubscriberCount(),before,'the subscription itself is unchanged');
  // The next playback is styled by the same subscription, before any new pass re-applies styles.
  const next=player(h);await h.go('#/video?id=b');
  const inner=addPrimary(h,next);await h.flush();
  assert.equal(inner.style.fontSize,'1.2vw');
});

test('a subtitle preset chosen in the panel off the video page does not make page builds scan',async t=>{
  const h=setupLive(t,{hash:'#/home'});
  h.JE.applySubtitleStyles('#ffffff','#000000ff',2,'sans-serif','none');
  h.scans.length=0;
  pageBuild(h,80);await h.flush();
  assert.deepEqual(h.scans,[]);
  // Its cue boxes still pick the style up once a player shows them.
  const dlg=player(h);const inner=addPrimary(h,dlg);await h.flush();
  assert.equal(inner.style.fontSize,'2vw');assert.equal(inner.style.padding,'0.2em 0.4em');
});
