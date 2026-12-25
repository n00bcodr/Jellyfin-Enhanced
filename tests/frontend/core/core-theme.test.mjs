import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';
function setup(t){const timers=new Map();let seq=0,changed,unsubscribed=0;const h=createHarness({html:'<section class="verticalSection"><span class="headerUsername">User</span><a class="lnkUserProfile"></a></section>',globals:{setTimeout:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq;},clearTimeout:id=>timers.delete(id)},JE:{cdn:{url:()=>'/JellyfinEnhanced/cdn/jellyfish/colors/'},helpers:{onBodyMutation:(id,fn)=>{changed=fn;return{unsubscribe:()=>unsubscribed++};}}}});t.after(()=>h.close());h.load('extras/theme-selector.js');return Object.assign(h,{timers,unsubscribed:()=>unsubscribed,flush:ms=>{for(const[id,timer]of[...timers])if(timer.ms===ms){timers.delete(id);timer.fn();}},change:()=>changed()});}
test('theme selector mounts once, reflects current user CSS and replaces old monitoring',t=>{
 const h=setup(t);h.window.localStorage.setItem('user-a-customCss','@import url("/JellyfinEnhanced/cdn/jellyfish/colors/ocean.css");');h.JE.initializeThemeSelector();h.change();h.flush(100);
 assert.equal(h.document.querySelector('select').value,'Ocean');assert.equal(h.document.querySelector('select').getAttribute('aria-label'),'Select theme');
 h.change();h.flush(100);assert.equal(h.document.querySelectorAll('#jellyfin-theme-selector').length,1);
 h.JE.initializeThemeSelector();assert.equal(h.unsubscribed(),1);assert.equal(h.document.querySelectorAll('#jellyfin-theme-selector-css').length,1);
});
test('theme selection stores local CDN CSS only for current user and default removes it',t=>{
 const h=setup(t);h.window.localStorage.setItem('other-customCss','keep');h.JE.initializeThemeSelector();h.change();h.flush(100);const select=h.document.querySelector('select');
 select.value='Forest';select.dispatchEvent(new h.window.Event('change'));assert.equal(h.window.localStorage.getItem('user-a-customCss'),'@import url("/JellyfinEnhanced/cdn/jellyfish/colors/forest.css");');assert.equal(h.window.localStorage.getItem('other-customCss'),'keep');assert.equal(h.window.sessionStorage.getItem('jellyfin-theme-applied'),'Forest');assert.equal(select.disabled,true);
 select.value='Default';select.dispatchEvent(new h.window.Event('change'));assert.equal(h.window.localStorage.getItem('user-a-customCss'),null);
});
test('daily-theme preference toggles accessibly without rerolling an already selected day',t=>{
 // Pin the page's clock one millisecond before UTC midnight, so the stored day and the day the page computes cannot differ.
 const h=setup(t);const RealDate=h.window.Date,now=RealDate.UTC(2026,0,1,23,59,59,999);
 h.window.Date=class extends RealDate{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};
 h.window.localStorage.setItem('user-a-lastRandomThemeDate',new h.window.Date().toISOString().split('T')[0]);h.JE.initializeThemeSelector();h.change();h.flush(100);const button=h.document.querySelector('#random-theme-button');
 assert.equal(button.getAttribute('aria-pressed'),'false');button.click();assert.equal(button.getAttribute('aria-pressed'),'true');assert.equal(h.window.localStorage.getItem('user-a-randomThemeEnabled'),'true');button.click();assert.equal(button.getAttribute('aria-pressed'),'false');
});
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
