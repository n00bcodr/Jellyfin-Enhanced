import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as nextTurn} from 'node:timers/promises';
import {createHarness,deferred} from '../helpers/harness.mjs';
import {advance} from '../helpers/runtime/clock.mjs';
function setup(t){
  const observers=[];const h=createHarness({html:'<section id="feed"><div class="itemsContainer"></div></section>',globals:{IntersectionObserver:class{constructor(fn){this.fn=fn;this.disconnected=false;observers.push(this);}observe(){}disconnect(){this.disconnected=true;}}}});
  t.after(()=>h.close());h.load('jellyseerr/seamless-scroll.js');const state={};
  const section=h.document.querySelector('section');section.getClientRects=()=>[{}];
  t.after(()=>h.JE.seamlessScroll.cleanupInfiniteScroll(state));
  return {...h,P:h.JE.seamlessScroll,state,section,observers};
}
test('sparse scroll historical regression: nonempty pages with no measured growth stop at safety valve',async t=>{
  const h=setup(t);let loads=0;h.P.setupInfiniteScroll(h.state,'#feed',async()=>{loads++;return {pages:1,rendered:1};},()=>true,()=>false);
  await nextTurn();assert.equal(loads,h.P.CONFIG.maxStuckFills);assert.ok(h.document.querySelector('.je-retry-row button'));
  h.observers[0].fn([{isIntersecting:true}]);await nextTurn();assert.equal(loads,h.P.CONFIG.maxStuckFills);
  h.document.querySelector('.je-retry-row button').click();await nextTurn();assert.equal(loads,2*h.P.CONFIG.maxStuckFills);
});
test('empty page budget pauses without dropping continuation and supplies remaining budget',async t=>{
  const h=setup(t);h.P.CONFIG.maxConsecutiveEmptyPages=4;const budgets=[];
  h.P.setupInfiniteScroll(h.state,'#feed',async hint=>{budgets.push(hint.pageBudget);return {pages:1,rendered:0};},()=>true,()=>false);
  await nextTurn();assert.deepEqual(budgets,[4,3,2,1]);assert.ok(h.document.querySelector('.je-retry-row'));
});
test('scroll zero-progress and exhausted feeds terminate without retries or runaway loads',async t=>{
  const h=setup(t);let loads=0;h.P.setupInfiniteScroll(h.state,'#feed',async()=>{loads++;return {pages:0,rendered:0};},()=>true,()=>false);
  await nextTurn();assert.equal(loads,1);assert.equal(h.document.querySelector('.je-retry-row'),null);
  h.P.setupInfiniteScroll(h.state,'#feed',async()=>{loads++;return {pages:1,rendered:1};},()=>false,()=>false);await nextTurn();assert.equal(loads,1);assert.equal(h.observers[0].disconnected,true);
});
test('hidden scroll sections do not fetch and teardown prevents pending load from fetching again',async t=>{
  const h=setup(t);let loads=0;h.section.getClientRects=()=>[];
  h.P.setupInfiniteScroll(h.state,'#feed',async()=>{loads++;},()=>true,()=>false);await nextTurn();assert.equal(loads,0);
  h.section.getClientRects=()=>[{}];const pending=deferred();h.P.setupInfiniteScroll(h.state,'#feed',async()=>{loads++;return pending.promise;},()=>true,()=>false);
  h.P.cleanupInfiniteScroll(h.state);pending.resolve({pages:1,rendered:1});await nextTurn();assert.equal(loads,1);assert.equal(h.state.fill,null);assert.equal(h.document.querySelector('.je-scroll-sentinel'),null);
});
test('a scroll inside the throttle window after a fill still fills when the window ends (no stall at the bottom)',async t=>{
  // The last scroll of a burst (the viewer stopping at the bottom right after a page landed) used to fall inside the
  // 100 ms scroll throttle and be dropped; at rest at the bottom nothing else woke the fill loop, so the feed stopped.
  const h=setup(t);let loads=0;let top=0;
  const proto=h.window.HTMLElement.prototype;const rect=proto.getBoundingClientRect;
  proto.getBoundingClientRect=function(){return this.classList.contains('je-scroll-sentinel')?{top,bottom:top+1,left:0,right:0,width:0,height:1,x:0,y:top}:rect.call(this);};
  h.P.setupInfiniteScroll(h.state,'#feed',async()=>{loads++;top+=3000;return {pages:1,rendered:20};},()=>true,()=>false);
  const settled=async(count,label)=>{const end=Date.now()+5000;while(loads<count){if(Date.now()>end)assert.fail(`${label}: ${loads} loads, expected ${count}`);await new Promise(r=>setTimeout(r,5));}await nextTurn();};
  await settled(2,'initial fill');assert.equal(loads,2,'two pages fill the read-ahead buffer');
  top-=4000;h.window.dispatchEvent(new h.window.Event('scroll'));await settled(3,'first scroll');
  top-=4000;h.window.dispatchEvent(new h.window.Event('scroll'));
  await settled(4,'the scroll inside the throttle window');assert.equal(loads,4);
});
test('a sideways row that Jellyfin moves is measured again for each further page and after a refresh, so that its arrows reach the last card',async t=>{
  // Jellyfin (elements/emby-scroller, lib/scroller) measures a row as it enters the page, not when cards come.
  const h=setup(t);h.section.innerHTML='<div class="emby-scroller"><div class="itemsContainer"></div></div>';
  const [row,strip]=[h.section.firstElementChild,h.section.querySelector('.itemsContainer')];let knows=0;
  Object.defineProperty(row,'clientWidth',{value:900});row.getScrollEventName=()=>'scrollanimate';row.scroller={reload(){knows=strip.childElementCount;}};
  const start=()=>h.P.setupInfiniteScroll(h.state,'#feed',async()=>({pages:0}),()=>false,()=>false,{horizontal:true});
  const cards=count=>Array.from({length:count},()=>Object.assign(h.document.createElement('div'),{className:'card'}));
  strip.append(...cards(20));start();await advance(50);
  for(const more of [20,40]){strip.append(...cards(20));await advance(50);assert.equal(knows,more+20);}
  h.P.cleanupInfiniteScroll(h.state);strip.replaceChildren(...cards(3));start();await advance(50);assert.equal(knows,3);
});
for(const dir of ['ltr','rtl'])test(`a sideways row holds the cards ahead that it needs, and loads further where the reading goes on (${dir})`,async t=>{
  // From right to left the first card is at the right and each further one left of it.
  const h=setup(t);h.section.innerHTML='<div class="emby-scroller"><div class="itemsContainer"></div></div>';h.document.documentElement.dir=dir;
  const [row,strip]=[h.section.firstElementChild,h.section.querySelector('.itemsContainer')];let read=0,loads=0;
  const box=(from,width)=>({left:dir==='rtl'?1000-from-width:from,right:dir==='rtl'?1000-from:from+width,width,top:0,bottom:200,height:200});
  for(const element of [h.section,row,strip])element.getBoundingClientRect=()=>box(0,1000);
  h.window.innerWidth=1000;
  const add=count=>{for(let i=0;i<count;i++){const card=h.document.createElement('div'),at=strip.childElementCount;card.className='card';card.getBoundingClientRect=()=>box(at*150-read,150);strip.append(card);}};
  add(8);assert.ok(h.P.cardsInView(strip,{horizontal:true})>0,'the next cards come into view');
  h.P.setupInfiniteScroll(h.state,'#feed',async()=>{loads++;add(20);return {pages:1,rendered:20};},()=>true,()=>false,{horizontal:true});
  await nextTurn();assert.equal(loads,1,'one page is enough for a row that nobody has touched');
  assert.equal(h.P.cardsInView(strip,{horizontal:true}),0,'further cards are out of sight');
  read=2000;row.dispatchEvent(new h.window.Event('wheel',{bubbles:true}));await nextTurn();assert.equal(loads,2,'read on: one more');
});
