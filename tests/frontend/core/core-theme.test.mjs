import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, englishT } from '../helpers/harness.mjs';
/** Loads of the page since the last call. window.location.reload() cannot be replaced in jsdom, which reports it as a navigation it does not implement. */
const reloads=h=>{const found=h.errors.filter(error=>/navigation/.test(error.message));for(const error of found)h.errors.splice(h.errors.indexOf(error),1);return found.length;};
function setup(t){const timers=new Map();let seq=0,changed,subscribed=0,unsubscribed=0;const h=createHarness({html:'<section class="verticalSection"><span class="headerUsername">User</span><a class="lnkUserProfile"></a></section>',globals:{setTimeout:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq;},clearTimeout:id=>timers.delete(id)},JE:{t:englishT,cdn:{url:()=>'/JellyfinEnhanced/cdn/jellyfish/colors/'},helpers:{onBodyMutation:(id,fn)=>{changed=fn;subscribed++;return{unsubscribe:()=>unsubscribed++};}}}});t.after(()=>{reloads(h);h.close();});h.load('extras/theme-selector.js');return Object.assign(h,{timers,watching:()=>subscribed-unsubscribed,flush:ms=>{for(const[id,timer]of[...timers])if(timer.ms===ms){timers.delete(id);timer.fn();}},change:()=>changed()});}
test('theme selector mounts once, reflects current user CSS and watches the page once',t=>{
 const h=setup(t);h.window.localStorage.setItem('user-a-customCss','@import url("/JellyfinEnhanced/cdn/jellyfish/colors/ocean.css");');h.JE.initializeThemeSelector();h.change();h.flush(100);
 assert.equal(h.document.querySelector('select').value,'Ocean');assert.equal(h.document.querySelector('select').getAttribute('aria-label'),'Select theme');
 h.change();h.flush(100);assert.equal(h.document.querySelectorAll('#jellyfin-theme-selector').length,1);
 h.JE.initializeThemeSelector();assert.equal(h.watching(),1);assert.equal(h.document.querySelectorAll('#jellyfin-theme-selector-css').length,1);
});
test('theme selection stores local CDN CSS only for current user and default removes it',t=>{
 const h=setup(t);h.window.localStorage.setItem('other-customCss','keep');h.JE.initializeThemeSelector();h.change();h.flush(100);const select=h.document.querySelector('select');
 select.value='Forest';select.dispatchEvent(new h.window.Event('change'));assert.equal(h.window.localStorage.getItem('user-a-customCss'),'@import url("/JellyfinEnhanced/cdn/jellyfish/colors/forest.css");');assert.equal(h.window.localStorage.getItem('other-customCss'),'keep');
 // This Jellyfin cannot be asked to draw its CSS again: the page loads anew and says then which theme it has.
 assert.equal(h.window.sessionStorage.getItem('jellyfin-theme-applied'),'Forest');assert.equal(reloads(h),1);
 select.value='Default';select.dispatchEvent(new h.window.Event('change'));assert.equal(h.window.localStorage.getItem('user-a-customCss'),null);
});
test('daily-theme preference toggles accessibly without rerolling an already selected day',t=>{
 // Pin the page's clock one millisecond before UTC midnight, so the stored day and the day the page computes cannot differ.
 const h=setup(t);const RealDate=h.window.Date,now=RealDate.UTC(2026,0,1,23,59,59,999);
 h.window.Date=class extends RealDate{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};
 const notices=[];h.window.Dashboard={alert:message=>notices.push(message)};
 h.window.localStorage.setItem('user-a-lastRandomThemeDate',new h.window.Date().toISOString().split('T')[0]);h.JE.initializeThemeSelector();h.change();h.flush(100);const button=h.document.querySelector('#random-theme-button');
 assert.equal(button.getAttribute('aria-label'),'Random daily theme');
 assert.equal(button.getAttribute('aria-pressed'),'false');button.click();assert.equal(button.getAttribute('aria-pressed'),'true');assert.equal(h.window.localStorage.getItem('user-a-randomThemeEnabled'),'true');button.click();assert.equal(button.getAttribute('aria-pressed'),'false');
 assert.deepEqual(notices,['Random daily theme turned ON.','Random daily theme turned OFF.']);
});
// Upstream a68ae162 replaced the marked block this tree's selector wrote (f8601ccc9) with a bare import line among the
// leading statements; a value in the block format is still read and taken over, markers and all.
test('theme selection changes only its own import and never drops the user\'s own custom CSS',t=>{
 const h=setup(t),own='.card { border-radius: 0; }\n/* my tweaks */',key='user-a-customCss',ls=h.window.localStorage;ls.setItem(key,own);
 h.JE.initializeThemeSelector();h.change();h.flush(100);const select=h.document.querySelector('select');assert.equal(select.value,'Default');
 select.value='Forest';select.dispatchEvent(new h.window.Event('change'));
 const forest=ls.getItem(key);assert.equal(forest,'@import url("/JellyfinEnhanced/cdn/jellyfish/colors/forest.css");\n'+own,'the theme import stays first so the browser applies it');
 select.value='Ocean';select.dispatchEvent(new h.window.Event('change'));
 const ocean=ls.getItem(key);assert.ok(ocean.endsWith(own),ocean);assert.doesNotMatch(ocean,/forest\.css/);assert.match(ocean,/ocean\.css/);
 h.document.getElementById('jellyfin-theme-selector').remove();h.change();h.flush(100);assert.equal(h.document.querySelector('select').value,'Ocean');
 const again=h.document.querySelector('select');again.value='Default';again.dispatchEvent(new h.window.Event('change'));assert.equal(ls.getItem(key),own);
 // A value the selector wrote before it marked its block (the import alone) is still replaced, not stacked.
 ls.setItem(key,'@import url("/JellyfinEnhanced/cdn/jellyfish/colors/ocean.css");');h.document.getElementById('jellyfin-theme-selector').remove();h.change();h.flush(100);
 const legacy=h.document.querySelector('select');assert.equal(legacy.value,'Ocean');legacy.value='Mint';legacy.dispatchEvent(new h.window.Event('change'));
 assert.doesNotMatch(ls.getItem(key),/ocean\.css/);assert.match(ls.getItem(key),/mint\.css/);
 // ...also when the user added their own CSS below that import.
 ls.setItem(key,'@import url("/JellyfinEnhanced/cdn/jellyfish/colors/ocean.css");\n'+own);h.document.getElementById('jellyfin-theme-selector').remove();h.change();h.flush(100);
 const extended=h.document.querySelector('select');assert.equal(extended.value,'Ocean');extended.value='Mint';extended.dispatchEvent(new h.window.Event('change'));
 assert.doesNotMatch(ls.getItem(key),/ocean\.css/);assert.match(ls.getItem(key),/mint\.css/);assert.ok(ls.getItem(key).endsWith(own));
 // ...and the marked block this selector wrote before: read as its theme, replaced without its markers.
 ls.setItem(key,'/* Jellyfin Enhanced theme selector: start */\n@import url("/JellyfinEnhanced/cdn/jellyfish/colors/ocean.css");\n/* Jellyfin Enhanced theme selector: end */\n'+own);h.document.getElementById('jellyfin-theme-selector').remove();h.change();h.flush(100);
 const marked=h.document.querySelector('select');assert.equal(marked.value,'Ocean');marked.value='Mint';marked.dispatchEvent(new h.window.Event('change'));
 assert.equal(ls.getItem(key),'@import url("/JellyfinEnhanced/cdn/jellyfish/colors/mint.css");\n'+own);
 ls.setItem(key,'/* Jellyfin Enhanced theme selector: start */\n@import url("/JellyfinEnhanced/cdn/jellyfish/colors/ocean.css");\n/* Jellyfin Enhanced theme selector: end */\n'+own);h.document.getElementById('jellyfin-theme-selector').remove();h.change();h.flush(100);
 const cleared=h.document.querySelector('select');cleared.value='Default';cleared.dispatchEvent(new h.window.Event('change'));assert.equal(ls.getItem(key),own);
});
// Upstream a68ae162 (#1173): the selector adds, replaces or removes only its own colour import, placed after the other leading statements.
const COLORS='/JellyfinEnhanced/cdn/jellyfish/colors/';
const line=name=>`@import url("${COLORS}${name}.css");`;
/** Opens the preferences row over the given Custom CSS and returns a way to pick themes and read the stored value. */
function picker(t,css){
 const h=setup(t);if(css!==null)h.window.localStorage.setItem('user-a-customCss',css);h.JE.initializeThemeSelector();h.change();h.flush(100);const select=h.document.querySelector('select');
 return {shown:select.value,pick(name){select.value=name;select.dispatchEvent(new h.window.Event('change'));return h.window.localStorage.getItem('user-a-customCss');}};
}
const FONT='@import url("https://fonts.googleapis.com/css2?family=Roboto:wght@400;700&display=swap");';
const BASE='@import url("https://cdn.jsdelivr.net/gh/n00bcodr/Jellyfish/theme.css");';
const RULES=':root { --x: 1; }\n.a::after { content: ";@import"; }';
test('choosing a theme keeps the rest of the custom CSS and Default takes only the theme back out (#1173)',t=>{
 const css=`/* mine; ${line('mint')} */\n${BASE}\n${FONT}\n${RULES}`;
 const p=picker(t,css);assert.equal(p.shown,'Default');
 const forest=`/* mine; ${line('mint')} */\n${BASE}\n${FONT}\n${line('forest')}\n${RULES}`;
 assert.equal(p.pick('Forest'),forest);
 assert.equal(p.pick('Ocean'),forest.replace(line('forest'),line('ocean')));
 assert.equal(p.pick('Default'),css);
});
test('the theme goes before style rules, after every leading statement (#1173)',t=>{
 assert.equal(picker(t,RULES).pick('Coal'),`${line('coal')}\n${RULES}`);
 assert.equal(picker(t,`@charset "utf-8";\n@layer a, b;\n${RULES}`).pick('Coal'),`@charset "utf-8";\n@layer a, b;\n${line('coal')}\n${RULES}`);
 assert.equal(picker(t,'@import "a.css" screen and (min-width: 1px)').pick('Coal'),`@import "a.css" screen and (min-width: 1px);\n${line('coal')}`);
});
test('older and hand-added colour imports are recognised and replaced, other imports are not (#1173)',t=>{
 const old='@import url("https://cdn.jsdelivr.net/gh/n00bcodr/Jellyfish/colors/aurora.css");';
 const absolute='@import url("http://media.example/jf/JellyfinEnhanced/cdn/jellyfish/colors/banana.css");';
 const p=picker(t,`${old}\n${absolute}\n${RULES}`);assert.equal(p.shown,'Banana');
 assert.equal(p.pick('Mint'),`${line('mint')}\n${RULES}`);
 const kept=[BASE,'@import url("https://cdn.jsdelivr.net/gh/n00bcodr/Jellyfish/colors/mine.css");','@import url("https://example.com/colors/ocean.css");',`@import url("${COLORS}ocean.css") screen;`].join('\n');
 const q=picker(t,kept);assert.equal(q.shown,'Default');assert.equal(q.pick('Default'),kept);
});
test('comments around statements never put the theme inside a rule or stall the page (#1173)',t=>{
 const layered='@layer base /* tweaks */ {\n  .a { /* note */ margin: 0; }\n}\n/* end */';
 assert.equal(picker(t,layered).pick('Mint'),`${line('mint')}\n${layered}`);
 const many=`@import url("a.css")\n${'/* section */\n'.repeat(40)}body { color: red; }`;
 const started=Date.now();assert.equal(picker(t,many).pick('Mint'),`${line('mint')}\n${many}`);assert.ok(Date.now()-started<2000);
});
test('the theme lands where the browser applies it and nothing later overrides it (#1173)',t=>{
 // An @layer statement after an @import ends the import section.
 assert.equal(picker(t,'@import url("a.css");\n@layer a, b;\n.x{}').pick('Coal'),`@import url("a.css");\n${line('coal')}\n@layer a, b;\n.x{}`);
 // theme.css imports a colour of its own, so the chosen one has to follow it.
 const p=picker(t,`${line('ocean')}\n${BASE}\n${line('mint')}\n${RULES}`);assert.equal(p.shown,'Mint');
 assert.equal(p.pick('Coal'),`${BASE}\n${line('coal')}\n${RULES}`);
 assert.equal(picker(t,'@import "a.css"; /* base */\n.x{}').pick('Coal'),`@import "a.css"; /* base */\n${line('coal')}\n.x{}`);
});
test('the CSS <!-- and --> markers before the statements are passed over like space',t=>{
 assert.equal(picker(t,`<!--\n${BASE}\n-->\n${RULES}`).pick('Coal'),`<!--\n${BASE}\n${line('coal')}\n-->\n${RULES}`);
 assert.equal(picker(t,`-->${line('ocean')}<!--${RULES}`).shown,'Ocean');
});
function newDay(t,{refuse,last}={}){
 const h=setup(t),ls=h.window.localStorage;ls.setItem('user-a-randomThemeEnabled','true');ls.setItem('user-a-customCss','.mine{}');if(last)ls.setItem('user-a-lastRandomThemeDate',last);
 const set=h.window.Storage.prototype.setItem;h.window.Storage.prototype.setItem=function(key,value){if(refuse&&key.endsWith(refuse))throw new h.window.DOMException('full','QuotaExceededError');return set.call(this,key,value);};
 if(refuse)h.expectConsoleError(/storage write error/);
 h.JE.initializeThemeSelector();
 return {reloads:reloads(h),css:ls.getItem('user-a-customCss'),date:ls.getItem('user-a-lastRandomThemeDate'),applied:h.window.sessionStorage.getItem('jellyfin-theme-applied')};
}
test('the daily random theme reloads the page only when the day and the theme were stored',t=>{
 const stored=newDay(t);assert.equal(stored.reloads,1);assert.match(stored.css,/colors\/\w+\.css/);assert.ok(stored.date);
 const noDate=newDay(t,{refuse:'lastRandomThemeDate'});assert.deepEqual(noDate,{reloads:0,css:'.mine{}',date:null,applied:null},'the next load would do the same, for ever');
 const noTheme=newDay(t,{refuse:'customCss'});assert.equal(noTheme.reloads,0);assert.equal(noTheme.css,'.mine{}');assert.equal(noTheme.applied,null);
});
test('a daily theme there was no room for is still due the same day',t=>{
 for(const last of [null,'2026-01-01'])assert.equal(newDay(t,{refuse:'customCss',last}).date,last);
});
