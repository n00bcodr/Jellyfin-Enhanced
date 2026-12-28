import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CSS_80} from '../../helpers/chromium-80.mjs';
import {createHarness,deferred} from '../../helpers/harness.mjs';
function setup(t,request=async()=>({size:1073741824,progress:50,totalPlaybackTicks:600000000,totalRuntimeTicks:1200000000})){
 const calls=[],saved=[],handlers=[];let epoch=0;const h=createHarness({html:'<div id="info" class="hide"></div>',JE:{currentSettings:{},t:key=>key,saveUserSettings:async(file,data)=>saved.push([file,{...data}]),core:{api:{plugin:(...args)=>{calls.push(args);return request(...args);}}},session:{getEpoch:()=>epoch,isCurrent:e=>e===epoch,onUserChange:(key,fn)=>handlers.push(fn)}}});
 t.after(()=>h.close());h.load('enhanced/itemdetails/features-details-media-info.js');return {...h,calls,saved,api:h.JE.internals.features,container:h.document.getElementById('info'),async settle(){await new Promise(done=>setImmediate(done));},switchUser(){epoch++;for(const fn of handlers)fn();}};
}
test('watch progress and file-size chips share request and deduplicate repeated rendering',async t=>{
 const h=setup(t);h.api.displayWatchProgress('item',h.container);h.api.displayItemSize('item',h.container);h.api.displayWatchProgress('item',h.container);h.api.displayItemSize('item',h.container);await h.settle();
 assert.equal(h.calls.length,1);assert.equal(h.container.classList.contains('hide'),false);assert.equal(h.container.children.length,2);assert.match(h.container.textContent,/50%/);assert.match(h.container.textContent,/1.*GB/);
});
test('watch progress cycles percentage/time/remaining and persists preference',async t=>{
 const h=setup(t);h.api.displayWatchProgress('item',h.container);await h.settle();const chip=h.container.firstChild;
 chip.click();assert.equal(h.JE.currentSettings.watchProgressMode,'time');assert.match(chip.textContent,/1m.*2m/);chip.click();assert.equal(h.JE.currentSettings.watchProgressMode,'remaining');assert.match(chip.textContent,/-1m/);chip.click();assert.equal(h.JE.currentSettings.watchProgressMode,'percentage');assert.equal(h.saved.length,3);
});
test('a title nobody has begun keeps its length when its page is opened again',async t=>{
 const h=setup(t,async()=>({...stats(0,100),totalPlaybackTicks:0}));for(const [mode,text] of [['time',/0m.*2m/],['remaining',/-2m/]]){
  h.JE.currentSettings.watchProgressMode=mode;h.container.replaceChildren();h.api.displayWatchProgress(mode,h.container);await h.settle();const first=h.container.textContent;assert.match(first,text);
  h.container.replaceChildren();h.api.displayWatchProgress(mode,h.container);await h.settle();assert.equal(h.container.textContent,first,mode);
 }
 assert.equal(h.calls.length,2,'the second time is drawn from what is known');
});
test('file-size cache distinguishes media source and failure keeps unavailable chip',async t=>{
 let fail=false;const h=setup(t,async()=>{if(fail)throw new Error('offline');return {size:100};});h.api.displayItemSize('item',h.container,'first');await h.settle();h.api.displayItemSize('item',h.container,'second');await h.settle();assert.equal(h.calls.length,2);assert.match(h.calls[1][0],/mediaSourceId=second/);
 fail=true;h.expectConsoleError(/Error fetching item size/);h.api.displayItemSize('other',h.container);await h.settle();assert.match(h.container.textContent,/-/);
});
test('old-user watch progress cannot repopulate cache after user switch',async t=>{
 const pending=deferred();let first=true;const h=setup(t,()=>{if(first){first=false;return pending.promise;}return Promise.resolve({progress:10});});h.api.displayWatchProgress('item',h.container);h.switchUser();pending.resolve({progress:99});await h.settle();h.container.replaceChildren();h.api.displayWatchProgress('item',h.container);await h.settle();assert.equal(h.calls.length,2);assert.match(h.container.textContent,/10%/);assert.doesNotMatch(h.container.textContent,/99/);
});
test('old-user file-size result cannot repopulate cache after user switch',async t=>{
 const pending=deferred();let first=true;const h=setup(t,()=>{if(first){first=false;return pending.promise;}return Promise.resolve({size:1024});});h.api.displayItemSize('item',h.container);h.switchUser();pending.resolve({size:1073741824});await h.settle();h.container.replaceChildren();h.api.displayItemSize('item',h.container);await h.settle();assert.equal(h.calls.length,2);assert.match(h.container.textContent,/1.*KB/);
});
test('audio language projection deduplicates tracks, omits undetermined and non-audio streams',async t=>{
 const h=setup(t);h.JE.cdn={flagSvg:code=>`/flags/${code}.svg`};h.load('core/media-language.js');h.window.ApiClient.ajax=async()=>({Items:[{Type:'Movie',MediaStreams:[{Type:'Audio',Language:'en-US'},{Type:'Audio',Language:'en-US'},{Type:'Audio',Language:'und'},{Type:'Subtitle',Language:'fr'}]}]});
 h.api.displayAudioLanguages('item',h.container);await h.settle();const languages=h.container.querySelectorAll('.audio-language-item');assert.equal(languages.length,1);assert.equal(languages[0].dataset.lang,'en-US');
});
test('audio language selected native source fallback excludes other versions',async t=>{
 const h=setup(t);h.JE.cdn={flagSvg:code=>`/flags/${code}.svg`};h.load('core/media-language.js');h.window.ApiClient.ajax=async()=>{throw new Error('not available');};h.window.ApiClient.getItem=async()=>({Type:'Movie',MediaSources:[{Id:'a',MediaStreams:[{Type:'Audio',Language:'en'}]},{Id:'b',MediaStreams:[{Type:'Audio',Language:'fr'}]}]});
 h.api.displayAudioLanguages('item',h.container,'b');await h.settle();assert.deepEqual(Array.from(h.container.querySelectorAll('.audio-language-item'),e=>e.dataset.lang),['fr']);
});
for(const [dir,on] of [['ltr',1],['rtl',-1]])test(`the wheel moves a long line of audio languages on, and back again (${dir})`,async t=>{
 const h=setup(t);h.document.documentElement.dir=dir;h.JE.cdn={flagSvg:code=>`/flags/${code}.svg`};h.load('core/media-language.js');
 h.window.ApiClient.ajax=async()=>({Items:[{Type:'Movie',MediaStreams:['en','fr','de','ja'].map(Language=>({Type:'Audio',Language}))}]});
 h.api.displayAudioLanguages('item',h.container);await h.settle();
 // From right to left a line begins at its right end, and scrollLeft counts down from 0.
 const line=h.container.querySelector('.audio-languages-container'),turn=deltaY=>{line.dispatchEvent(new h.window.WheelEvent('wheel',{deltaY,cancelable:true}));return line.scrollLeft;};
 assert.deepEqual([turn(100),turn(-40)],[on*100,on*60]);
});
// Chromium 80 to 83 (older TVs) has no gap in a flex row: old-styles.ts says it as a margin, which counts instead of one in the style attribute.
for(const [what,streams,row,first] of [
 ['the comma between two languages keeps its space on both sides',['en','fr'],'.audio-languages-container',1],
 ['the icon keeps its space when no language is known',[],'.mediaInfoItem-audioLanguage',0]])test(`in Chromium 80 ${what}`,async t=>{
 const h=setup(t);h.JE.cdn={flagSvg:code=>`/flags/${code}.svg`};h.load('core/media-language.js');
 h.window.ApiClient.ajax=async()=>({Items:[{Type:'Movie',MediaStreams:streams.map(Language=>({Type:'Audio',Language}))}]});
 h.window.CSS=CSS_80;h.JE.core.navigation={onNavigate(){}};h.JE.loader={ensure:async()=>h.load('enhanced/player/subtitles.js')};h.load('core/dom-observer.js');await h.settle();
 h.api.displayAudioLanguages('item',h.container);await h.settle();await h.settle();
 const el=h.container.querySelector(row).children[first],rules=[...h.document.styleSheets].flatMap(sheet=>[...sheet.cssRules]).filter(rule=>rule.selectorText&&el.matches(rule.selectorText));
 /** The space on a side in em: the padding, and the margin that counts, which is that of the row where it has one (`!important`). */
 const em=text=>Number(/([\d.]+)em\)?$/.exec(text)?.[1]??0);
 const space=side=>Math.round(100*(em(el.style.getPropertyValue(`padding-${side}`))+em(rules.findLast(rule=>rule.style.getPropertyPriority(`margin-${side}`))?.style.getPropertyValue(`margin-${side}`)??el.style.getPropertyValue(`margin-${side}`))))/100;
 assert.ok(rules.some(rule=>rule.style.getPropertyPriority('margin-right')),'the gap of the row is a margin');
 assert.deepEqual([space('left'),space('right')],first?[0.25,0.35]:[0,0.4]);
});
// Upstream c22870b2: /tag-data lists each MediaSource by Id only and puts the requested source's streams on the top level.
test('audio language for a selected version reads the top-level streams when its source entry carries none',async t=>{
 const h=setup(t);h.JE.cdn={flagSvg:code=>`/flags/${code}.svg`};h.load('core/media-language.js');h.window.ApiClient.ajax=async()=>({Items:[{Type:'Movie',MediaStreams:[{Type:'Video',Language:'und'},{Type:'Audio',Language:'eng'}],MediaSources:[{Id:'a'}]}]});
 h.api.displayAudioLanguages('item',h.container,'a');await h.settle();assert.deepEqual(Array.from(h.container.querySelectorAll('.audio-language-item'),e=>e.dataset.lang),['eng']);
});
test('audio language for a selected version never borrows another version\'s streams, with or without top-level ones',async t=>{
 const h=setup(t);h.JE.cdn={flagSvg:code=>`/flags/${code}.svg`};h.load('core/media-language.js');h.window.ApiClient.ajax=async()=>({Items:[{Type:'Movie',MediaStreams:[{Type:'Audio',Language:'eng'}],MediaSources:[{Id:'a'},{Id:'b',MediaStreams:[{Type:'Audio',Language:'fra'}]}]}]});
 h.api.displayAudioLanguages('item',h.container,'a');await h.settle();assert.deepEqual(Array.from(h.container.querySelectorAll('.audio-language-item'),e=>e.dataset.lang),['eng']);
});
test('audio languages ask tag-data for no quality summary, for a series, its first episode and a selected version',async t=>{
 const h=setup(t);h.JE.cdn={flagSvg:code=>`/flags/${code}.svg`};h.load('core/media-language.js');const urls=[];
 // The harness drops query parameters: keep them, to see what each request asks for.
 h.window.ApiClient.getUrl=(path,params)=>`${path}?${new URLSearchParams(params||{})}`;
 h.window.ApiClient.ajax=async({url})=>{urls.push(url);return urls.length===1?{Items:[{Id:'show',Type:'Series',FirstEpisode:{Id:'pilot'}}]}:{Items:[{Id:'pilot',Type:'Episode',MediaStreams:[{Type:'Audio',Language:'ja'}]}]};};
 h.api.displayAudioLanguages('show',h.container);await h.settle();await h.settle();
 assert.deepEqual(Array.from(h.container.querySelectorAll('.audio-language-item'),e=>e.dataset.lang),['ja']);
 assert.equal(urls.length,2);
 for(const url of urls){assert.match(url,/^\/JellyfinEnhanced\/tag-data\//);assert.equal(new URLSearchParams(url.split('?')[1]).get('qualitySummary'),'false');}
 h.container.replaceChildren();h.api.displayAudioLanguages('movie',h.container,'b');await h.settle();await h.settle();
 const version=new URLSearchParams(urls[2].split('?')[1]);assert.equal(version.get('mediaSourceId'),'b');assert.equal(version.get('qualitySummary'),'false');
});
test('old-user audio languages cannot repopulate cache after user switch',async t=>{
 const h=setup(t);h.JE.cdn={flagSvg:code=>`/flags/${code}.svg`};h.load('core/media-language.js');const pending=deferred();let calls=0;h.window.ApiClient.ajax=()=>{calls++;return calls===1?pending.promise:Promise.resolve({Items:[{Type:'Movie',MediaStreams:[{Type:'Audio',Language:'fr'}]}]});};
 h.api.displayAudioLanguages('item',h.container);await h.settle();h.switchUser();pending.resolve({Items:[{Type:'Movie',MediaStreams:[{Type:'Audio',Language:'en'}]}]});await h.settle();h.container.replaceChildren();h.api.displayAudioLanguages('item',h.container);await h.settle();assert.equal(calls,2);assert.deepEqual(Array.from(h.container.querySelectorAll('.audio-language-item'),e=>e.dataset.lang),['fr']);
});
const stats=(progress,size)=>({size,progress,totalPlaybackTicks:600000000,totalRuntimeTicks:1200000000});
test('a failed lookup is not cached as a result: the next visit asks again and shows the answer',async t=>{
 let fail=true;const h=setup(t,async()=>{if(fail)throw new Error('server restarting');return stats(50,1073741824);});
 h.expectConsoleError(/Error fetching watch progress/);h.expectConsoleError(/Error fetching item size/);
 h.api.displayWatchProgress('item',h.container);h.api.displayItemSize('item',h.container);await h.settle();assert.equal(h.calls.length,1);
 fail=false;h.container.replaceChildren();h.api.displayWatchProgress('item',h.container);h.api.displayItemSize('item',h.container);await h.settle();
 assert.equal(h.calls.length,2);assert.match(h.container.textContent,/50%/);assert.match(h.container.textContent,/1.*GB/);
 // Audio languages: the item could not be read at all, then it could.
 h.JE.cdn={flagSvg:code=>`/flags/${code}.svg`};h.load('core/media-language.js');let down=true;h.expectConsoleError(/Error fetching audio languages/);
 h.window.ApiClient.ajax=async()=>{if(down)throw new Error('offline');return {Items:[{Type:'Movie',MediaStreams:[{Type:'Audio',Language:'fr'}]}]};};h.window.ApiClient.getItem=async()=>{throw new Error('offline');};
 h.container.replaceChildren();h.api.displayAudioLanguages('item',h.container);await h.settle();assert.equal(h.container.querySelectorAll('.audio-language-item').length,0);
 down=false;h.container.replaceChildren();h.api.displayAudioLanguages('item',h.container);await h.settle();
 assert.deepEqual(Array.from(h.container.querySelectorAll('.audio-language-item'),e=>e.dataset.lang),['fr']);
 // A series whose first episode could not be read is not "no languages" either.
 let episodeDown=true;h.window.ApiClient.ajax=async request=>{if(request.type==='POST'){const ids=JSON.parse(request.data);return {Items:[ids[0]==='show'?{Type:'Series',Id:'show'}:{Type:'Episode',Id:'ep',MediaStreams:[{Type:'Audio',Language:'de'}]}]};}if(episodeDown)throw new Error('offline');return {Items:[{Type:'Episode',Id:'ep'}]};};
 h.container.replaceChildren();h.api.displayAudioLanguages('show',h.container);await h.settle();assert.equal(h.container.querySelectorAll('.audio-language-item').length,0);
 episodeDown=false;h.container.replaceChildren();h.api.displayAudioLanguages('show',h.container);await h.settle();
 assert.deepEqual(Array.from(h.container.querySelectorAll('.audio-language-item'),e=>e.dataset.lang),['de']);
});
for(const [mode,known] of [['percentage','50%'],['time','1m / 2m'],['remaining','-1m / 2m']])test(`a watch progress that could not be read is not shown as nothing watched (${mode})`,async t=>{
 let fail=true;const h=setup(t,async()=>{if(fail)throw new Error('server restarting');return stats(50,1073741824);}),text=()=>h.container.textContent.trim();h.JE.currentSettings.watchProgressMode=mode;h.expectConsoleError(/Error fetching watch progress/);
 h.api.displayWatchProgress('item',h.container);await h.settle();assert.equal(text(),'-','as the file size beside it');
 h.container.firstChild.click();assert.equal(text(),'-');assert.deepEqual(h.saved,[]);
 fail=false;h.container.replaceChildren();h.api.displayWatchProgress('item',h.container);await h.settle();assert.equal(text(),known);
});
test('bitrate chip shows the selected version\'s video bitrate and cycles to total on click',async t=>{
 const h=setup(t);h.JE.helpers={getItemCached:async()=>({MediaSources:[{Id:'a',Bitrate:2000000},{Id:'b',Bitrate:12345678,MediaStreams:[{Type:'Video',BitRate:11000000}]}]})};
 await h.api.displayItemBitrate('item',h.container,'b');const chip=h.container.querySelector('.mediaInfoItem-bitrate');
 assert.equal(chip.textContent,'videocam11.0 Mbps');assert.equal(chip.title,'bitrate_video_tooltip');
 chip.click();assert.equal(chip.textContent,'speed12.3 Mbps');assert.equal(chip.title,'bitrate_total_tooltip');assert.equal(h.JE.currentSettings.itemBitrateMode,'total');
 chip.click();assert.equal(chip.textContent,'videocam11.0 Mbps');assert.equal(h.saved.length,2);
 await h.api.displayItemBitrate('item',h.container,'a');const only=h.container.querySelector('.mediaInfoItem-bitrate');
 assert.equal(h.container.children.length,1);assert.equal(only.textContent,'speed2.0 Mbps');only.click();assert.equal(h.saved.length,2,'nothing to switch to');
});
test('bitrate chip stays hidden when Jellyfin knows no bitrate',async t=>{
 const h=setup(t);h.JE.helpers={getItemCached:async()=>({MediaSources:[{Id:'a'}]})};
 await h.api.displayItemBitrate('item',h.container,'a');assert.equal(h.container.querySelector('.mediaInfoItem-bitrate').style.display,'none');
});
test('the watch progress chip is a button for the keyboard too',async t=>{
 const h=setup(t);h.api.displayWatchProgress('item',h.container);await h.settle();const chip=h.container.firstChild;
 assert.equal(chip.getAttribute('role'),'button');assert.equal(chip.tabIndex,0);
 for(const [key,mode] of [['Enter','time'],[' ','remaining'],['a','remaining']]){chip.dispatchEvent(new h.window.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));assert.equal(h.JE.currentSettings.watchProgressMode,mode,key);}
});
test('the bitrate chip is a button for the keyboard and the remote when there is something to switch to',async t=>{
 const h=setup(t);let MediaSources=[{Id:'a',Bitrate:12345678,MediaStreams:[{Type:'Video',BitRate:11000000}]}];h.JE.helpers={getItemCached:async()=>({MediaSources})};
 await h.api.displayItemBitrate('item',h.container,'a');const chip=h.container.querySelector('.mediaInfoItem-bitrate');
 assert.equal(chip.getAttribute('role'),'button');assert.equal(chip.tabIndex,0);assert.equal(chip.classList.contains('focusable'),true,'where the remote stops');
 const press=(key,repeat=false)=>{const event=new h.window.KeyboardEvent('keydown',{key,repeat,bubbles:true,cancelable:true});chip.dispatchEvent(event);return event.defaultPrevented;};
 chip.focus();
 assert.equal(press('Enter'),true);assert.match(chip.textContent,/12\.3 Mbps/);assert.equal(press('Enter',true),true);assert.match(chip.textContent,/12\.3 Mbps/,'a key held down is one press');
 assert.equal(press(' '),true);assert.match(chip.textContent,/11\.0 Mbps/);assert.equal(press('a'),false);assert.equal(h.saved.length,2);assert.equal(h.document.activeElement,chip);
 MediaSources=[{Id:'b',Bitrate:2000000}];await h.api.displayItemBitrate('other',h.container,'b');const only=h.container.querySelector('.mediaInfoItem-bitrate');
 assert.equal(only.hasAttribute('role'),false);assert.equal(only.tabIndex,-1);assert.equal(only.classList.contains('focusable'),false);
});
