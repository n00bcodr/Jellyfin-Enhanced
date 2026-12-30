import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHarness, englishT, plain} from '../../helpers/harness.mjs';
function setup(t,html=''){
  let callback;let subscriptions=0;let releases=0;
  const h=createHarness({html,JE:{t:englishT,currentSettings:{},helpers:{onBodyMutation:(id,fn)=>{callback=fn;subscriptions++;return {unsubscribe(){releases++;}};}}}});
  t.after(()=>h.close());h.load('enhanced/player/subtitles.js');
  return {...h, mutate:node=>callback([{addedNodes:[node]}]),counts:()=>({subscriptions,releases})};
}
for(const [color,expected] of [['transparent',{swatch:'#ffffff',alphaValue:0}],['#123456',{swatch:'#123456',alphaValue:255}],['#12345680',{swatch:'#123456',alphaValue:128}],[null,{swatch:'#ffffff',alphaValue:10}],['bad',{swatch:'#ffffff',alphaValue:10}],['#"><b>x',{swatch:'#ffffff',alphaValue:10}],['#zzzzzz80',{swatch:'#ffffff',alphaValue:10}]]){
  test(`subtitle color decoding ${color}`,t=>{const h=setup(t);assert.deepEqual(plain(h.JE.decodeSubtitleColor(color,{fallbackSwatch:'#ffffff',fallbackAlphaValue:10})),expected);});
}
test('a crafted subtitle colour or font never adds a declaration to the ::cue rule or the subtitle element',t=>{
  const h=setup(t,'<video></video><div class="videoSubtitles"><div class="videoSubtitlesInner">Cue</div></div>');
  const native=h.document.createElement('style');native.id='htmlvideoplayer-cuestyle';h.document.head.append(native);
  const payload='red; background-image: url(https://tracker.invalid/x)';
  h.JE.currentSettings.customSubtitleTextColor=payload;h.JE.currentSettings.customSubtitleBgColor=payload;
  h.JE.applySavedStylesWhenReady();
  const rule=()=>h.document.getElementById('je-html-videoplayer-cuestyle').sheet.cssRules[0].cssText;
  assert.doesNotMatch(rule(),/tracker\.invalid|background-image/);
  assert.match(rule(),/color: #FFFFFFFF/i,'the default text colour instead');
  // A font value from the caller is held to the same rule.
  h.JE.applySubtitleStyles('#ffff00','transparent',1.8,'serif; background-image: url(https://tracker.invalid/f)','none');
  assert.doesNotMatch(rule(),/tracker\.invalid|background-image/);
  assert.match(rule(),/color: #ffff00/i,'a valid colour is kept');
  const inner=h.document.querySelector('.videoSubtitlesInner');
  assert.doesNotMatch(inner.getAttribute('style'),/tracker\.invalid/);
});
test('the subtitle presets are named in the language of the moment, and typefaces by their own names',t=>{
  const h=setup(t),names=()=>[h.JE.subtitlePresets,h.JE.fontSizePresets,h.JE.fontFamilyPresets,h.JE.subtitleTextEffectPresets].map(list=>list.map(preset=>preset.name));
  assert.deepEqual(plain(names()),[['Clean White','Classic Black Box','Netflix Style','Cinema Yellow','Soft Gray','High Contrast'],['Tiny','Small','Normal','Large','Extra Large','Gigantic'],
   ['Default','Noto Sans','Sans Serif','Typewriter','Roboto'],['Auto','None','Shadow','Outline','Outline + Shadow']]);
  h.JE.t=key=>`de:${key}`;
  assert.deepEqual(names().flat().filter(name=>!name.startsWith('de:')),['Noto Sans','Roboto']);
});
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
test('a subtitle size keeps a readable least size on a narrow screen, however the player draws the text',t=>{
  const h=setup(t,'<video></video><div class="videoSubtitles"><div class="videoSubtitlesInner">Cue</div></div>');
  const native=h.document.createElement('style');native.id='htmlvideoplayer-cuestyle';h.document.head.append(native);
  // The size in pixels at a window width: a share of the width alone is under 5px on an upright phone.
  const px=(value,width)=>{const [,vw,least]=/^(?:max\()?([\d.]+)vw(?:, ?([\d.]+)px\))?$/.exec(value)??[];return Math.max(vw*width/100,Number(least??0));};
  const sizes=()=>[h.document.querySelector('.videoSubtitlesInner').style.fontSize,h.document.getElementById('je-html-videoplayer-cuestyle').sheet.cssRules[0].style.getPropertyValue('font-size')];
  h.JE.applySavedStylesWhenReady();
  for(const size of sizes()){assert.equal(px(size,390),16,`Normal on an upright phone: ${size}`);assert.equal(px(size,844),16);assert.equal(px(size,1920),23.04,'a wide screen keeps its size');}
  let last=0;
  h.JE.fontSizePresets.forEach((preset,index)=>{h.JE.currentSettings.selectedFontSizePresetIndex=index;h.JE.applySavedStylesWhenReady();
    const [element,cue]=sizes().map(size=>px(size,390));assert.equal(element,cue);assert.ok(element>last,`${preset.name} stays larger than the one before it`);last=element;});
});
test('new subtitle nodes inherit chosen style and leaving playback releases observer',t=>{
  const h=setup(t,'<video></video>');
  h.JE.applySubtitleStyles('#ffff00','transparent',1.8,'sans-serif','none');
  const container=h.document.createElement('div');container.className='videoSubtitles';container.innerHTML='<div class="videoSecondarySubtitlesInner">Late cue</div>';
  h.document.body.append(container);h.mutate(container);
  assert.equal(container.firstChild.style.fontSize,'max(1.8vw, 24px)');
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
  assert.equal(primary.style.fontSize,'max(1.8vw, 24px)');assert.equal(primary.style.getPropertyPriority('color'),'important');
  assert.equal(h.document.querySelector('.videoSubtitles').style.left,'50%');
  const secondary=addSecondary(h);await h.flush();
  assert.equal(secondary.style.fontSize,'max(1.8vw, 24px)');
  // A later primary track reuses the container jellyfin-web left in place.
  primary.remove();await h.flush();
  const again=h.document.createElement('div');again.className='videoSubtitlesInner';h.document.querySelector('.videoSubtitles').appendChild(again);await h.flush();
  assert.equal(again.style.fontSize,'max(1.8vw, 24px)');
  // A cue box added straight into the page is a player element too.
  const loose=h.document.createElement('div');loose.className='videoSubtitlesInner';h.document.body.append(loose);await h.flush();
  assert.equal(loose.style.fontSize,'max(1.8vw, 24px)');
});

test('a player container that arrives with its subtitles already inside is styled off the video page',async t=>{
  const h=setupLive(t,{hash:'#/details?id=a'});
  h.JE.applySubtitleStyles('#ffff00','transparent',1.2,'sans-serif','none');
  const dlg=h.document.createElement('div');dlg.className='videoPlayerContainer';dlg.innerHTML='<video></video><div class="videoSubtitles"><div class="videoSubtitlesInner"></div></div>';
  h.document.body.prepend(dlg);await h.flush();
  assert.equal(dlg.querySelector('.videoSubtitlesInner').style.fontSize,'max(1.2vw, 16px)');
  assert.equal(dlg.querySelector('.videoSubtitles').style.left,'50%');
});

test('on the video page every added element is still searched for subtitles',async t=>{
  const h=setupLive(t,{html:'<video></video>'});
  h.JE.applySavedStylesWhenReady();
  const wrapper=h.document.createElement('div');wrapper.innerHTML='<div class="videoSubtitles"><div class="videoSubtitlesInner"></div></div>';
  h.document.body.append(wrapper);await h.flush();
  assert.equal(wrapper.querySelector('.videoSubtitlesInner').style.fontSize,'max(1.2vw, 16px)');
  assert.equal(wrapper.querySelector('.videoSubtitles').style.bottom,'5%');
  h.scans.length=0;pageBuild(h);await h.flush();
  assert.ok(h.scans.length>0,'page builds on the video page are scanned as before');
});

test('after leaving playback the subscriber is released, page builds elsewhere are not scanned, and the next playback is styled',async t=>{
  const h=setupLive(t);
  const dlg=player(h);h.JE.applySavedStylesWhenReady();
  assert.equal(h.JE.core.dom.getBodySubscriberCount(),1);
  addPrimary(h,dlg);await h.flush();
  // Back: the route changes first, then jellyfin-web tears the player down.
  await h.go('#/home');dlg.remove();await h.flush();
  h.scans.length=0;
  const page=pageBuild(h,120);await h.flush();
  assert.deepEqual(h.scans,[],'no subtree walk for a page build off the video page');
  assert.equal(page.querySelectorAll('[data-je-subtitle-styled]').length,0);
  // Upstream keeps the subscription for good; here navigation ends it (the player's lifetime), and the video page's
  // own pass (events.js) starts it again.
  assert.equal(h.JE.core.dom.getBodySubscriberCount(),0,'released with the page');
  const next=player(h);await h.go('#/video?id=b');h.JE.applySavedStylesWhenReady();
  const inner=addPrimary(h,next);await h.flush();
  assert.equal(inner.style.fontSize,'max(1.2vw, 16px)');
});

test('a subtitle preset chosen in the panel off the video page does not make page builds scan',async t=>{
  const h=setupLive(t,{hash:'#/home'});
  h.JE.applySubtitleStyles('#ffffff','#000000ff',2,'sans-serif','none');
  h.scans.length=0;
  pageBuild(h,80);await h.flush();
  assert.deepEqual(h.scans,[]);
  // Its cue boxes still pick the style up once a player shows them.
  const dlg=player(h);const inner=addPrimary(h,dlg);await h.flush();
  assert.equal(inner.style.fontSize,'max(2vw, 26.7px)');assert.equal(inner.style.padding,'0.2em 0.4em');
});
test("the administrator's Default Subtitle Style is what the player draws, and nobody's own colours are touched",t=>{
  const h=setup(t,'<video></video><div class="videoSubtitles"><div class="videoSubtitlesInner">Cue</div></div>');
  const native=h.document.createElement('style');native.id='htmlvideoplayer-cuestyle';h.document.head.append(native);
  h.load('enhanced/config.js');
  // What the server stores for a user who never chose a style: the administrator's style with the colours nobody picked.
  const drawn=(settings,pluginConfig={})=>{Object.assign(h.JE,{pluginConfig,userConfig:{settings}});h.JE.currentSettings=h.JE.loadSettings();h.JE.applySavedStylesWhenReady();
   const {color,backgroundColor}=h.document.querySelector('.videoSubtitlesInner').style;return [color,backgroundColor];};
  const unpicked={customSubtitleTextColor:'#FFFFFFFF',customSubtitleBgColor:'#00000000',usingCustomColors:false};
  const yellow=drawn({selectedStylePresetIndex:3,customSubtitleTextColor:'#FFFF00FF',customSubtitleBgColor:'#000000B2',usingCustomColors:false});
  const white=drawn({selectedStylePresetIndex:0,...unpicked});
  assert.notDeepEqual(yellow,white);
  assert.deepEqual(drawn({selectedStylePresetIndex:3,...unpicked}),yellow,'Cinema Yellow is chosen in the panel, so it is yellow');
  assert.deepEqual(drawn({},{DefaultSubtitleStyle:3}),yellow,'also for a user without a stored document');
  // A version before this one applied the style and left the colours of the one before.
  assert.deepEqual(drawn({selectedStylePresetIndex:3,customSubtitleTextColor:'#FFFFFFFF',customSubtitleBgColor:'transparent',usingCustomColors:false}),yellow);
  assert.deepEqual(drawn({selectedStylePresetIndex:0,customSubtitleTextColor:'#FFFF00FF',customSubtitleBgColor:'#000000B2',usingCustomColors:false}),
   drawn({selectedStylePresetIndex:0,customSubtitleTextColor:'#FFFFFFFF',customSubtitleBgColor:'transparent',usingCustomColors:false}));
  assert.deepEqual(drawn({selectedStylePresetIndex:3,...unpicked,usingCustomColors:true}),white,'white was picked by hand');
});
test('the settings know the colours of a chosen style on a page that has no player',t=>{
  const h=createHarness({JE:{t:englishT,pluginConfig:{},userConfig:{settings:{selectedStylePresetIndex:3}}}});
  t.after(()=>h.close());h.load('enhanced/config.js');
  const {customSubtitleTextColor,customSubtitleBgColor}=h.JE.loadSettings();
  h.load('enhanced/player/subtitles.js');
  const {textColor,bgColor}=h.JE.subtitlePresets[3];
  assert.deepEqual([customSubtitleTextColor,customSubtitleBgColor],[textColor,bgColor]);
  assert.equal(textColor,'#FFFF00FF');
});
test('a browser that knows no #rrggbbaa, on an older TV, gets the chosen colours all the same; every other gets them as they are stored',t=>{
  for(const [knows,text,box] of [[false,'rgba(255,255,0,1)','rgba(0,0,0,0.698)'],[true,'#FFFF00FF','#000000B2']]){
    const h=setup(t,'<video></video><div class="videoSubtitles"><div class="videoSubtitlesInner">Cue</div></div>');
    const native=h.document.createElement('style');native.id='htmlvideoplayer-cuestyle';h.document.head.append(native);
    h.window.CSS={supports:(name,value)=>knows||!/#(?:.{8}|.{4})\b/.test(value??name)};
    Object.assign(h.JE.currentSettings,{customSubtitleTextColor:'#FFFF00FF',customSubtitleBgColor:'#000000B2'});
    const rules=[],sheet=h.window.CSSStyleSheet.prototype,{insertRule}=sheet;
    sheet.insertRule=function(rule,at){rules.push(rule);return insertRule.call(this,rule,at);};
    h.JE.applySavedStylesWhenReady();
    assert.ok(rules[0].includes(`background-color: ${box} !important`)&&rules[0].includes(`color: ${text} !important`),rules[0]);
    assert.notEqual(h.document.querySelector('.videoSubtitlesInner').style.color,'');
    // With nothing behind it the text keeps its shadow.
    h.JE.currentSettings.customSubtitleBgColor='#00000000';
    h.JE.applySavedStylesWhenReady();
    assert.match(rules[1],/text-shadow: 0 0 4px/);
  }
});
