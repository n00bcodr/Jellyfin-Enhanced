import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';
const flush = () => new Promise(resolve => setImmediate(resolve));
const delay = (h, ms) => new Promise(resolve => h.window.setTimeout(resolve, ms));
async function setup(t) {
  let epoch = 0, active = true, userFound = true, navigate;
  const resets = new Map(), searchCalls = [];
  const h = createHarness({html: `<div id="searchPage"><div class="searchFields"><div class="inputContainer"><input id="searchTextInput"></div></div><div class="searchResults"><div id="native" class="verticalSection">Native movie</div><div id="preserved" class="verticalSection hide">Hidden by host</div><div id="empty" class="noItemsMessage">No items</div></div></div>`, JE: {
    pluginConfig: {JellyseerrEnabled:true,JellyseerrShowGenreDiscovery:false},t:k=>k,toast(){},escapeHtml:value=>String(value),
    session:{getEpoch:()=>epoch,isCurrent:e=>e===epoch,onUserChange:(name,fn)=>resets.set(name,fn)},
    helpers:{onBodyMutation(){},onNavigate(fn){navigate=fn;},trackUsage(){}},
    cdn:{selfhst:()=>'/seerr.svg'},core:{ui:{addTouchTapListener(){}},api:{fetch:async()=>({active,userFound}),plugin:async()=>({})}},
    jellyseerrAPI:{requestMedia:async()=>({id:7}),checkUserStatus:async()=>({active,userFound}),search:async(...args)=>{searchCalls.push(args);return {results:[],totalPages:1};},fetchCollectionsForSearchResults:async()=>[]}
  }});
  t.after(()=>h.close());
  for (const file of ['seerr-status.js','ui/ui-icons.js','ui/ui-styles.js','ui/ui-results.js','jellyseerr.js']) {
    h.load(`jellyseerr/${file}`);
  }
  h.JE.initializeJellyseerrScript(); await flush();
  const input=h.document.getElementById('searchTextInput'); input.value='film';
  h.document.querySelector('.searchResults').insertAdjacentHTML('beforeend','<div class="jellyseerr-section"><h2 class="sectionTitle">Discover<button id="refresh">Refresh</button></h2><div class="itemsContainer"></div></div>');
  const icon=h.document.getElementById('jellyseerr-search-icon');
  const toggle=()=>icon.dispatchEvent(new h.window.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
  return {...h,input,icon,toggle,searchCalls,changeIdentity(status={active:true,userFound:true}){epoch++;active=status.active;userFound=status.userFound;for(const fn of resets.values())fn();},navigate:()=>navigate(),inputEvent:()=>input.dispatchEvent(new h.window.Event('input',{bubbles:true}))};
}
const shown=(h,id)=>h.window.getComputedStyle(h.document.getElementById(id)).display!=='none';
function seerrOnly(h) {
  assert.equal(h.document.getElementById('searchPage').classList.contains('je-search-seerr'),true,'Seerr-only class on the page');
  assert.equal(shown(h,'native'),false,'native section hidden');
  assert.equal(shown(h,'empty'),false,'native empty message hidden');
}
function restored(h) {
  assert.equal(h.document.getElementById('searchPage').classList.contains('je-search-seerr'),false,'Seerr-only class removed');
  assert.equal(shown(h,'native'),true,'native section restored');
  assert.equal(shown(h,'empty'),true,'native empty message restored');
  assert.equal(h.document.getElementById('preserved').classList.contains('hide'),true,'host-owned hiding preserved');
  assert.equal(h.document.querySelector('#jellyseerr-placeholder'),null,'no temporary placement');
  assert.equal(h.icon.classList.contains('is-filter-active'),false,'filter icon off');
}
for (const [label,status] of [['linked account',{active:true,userFound:true}],['unlinked account',{active:true,userFound:false}],['disabled server',{active:false,userFound:false}]]) {
  test(`SRC-R1B-001: ${label} reset restores native results before status resolves`,async t=>{
    const h=await setup(t);h.toggle();seerrOnly(h);
    h.changeIdentity(status);restored(h);await delay(h,10);restored(h);
  });
}
test('query cleared restores native results and the icon',async t=>{const h=await setup(t);h.toggle();h.input.value='';h.inputEvent();restored(h);});
test('query replaced restores native results before a new row',async t=>{const h=await setup(t);h.toggle();h.input.value='other';h.inputEvent();await delay(h,230);restored(h);});
test('navigation away restores retained search DOM',async t=>{const h=await setup(t);h.toggle();h.document.getElementById('searchPage').classList.add('hide');h.navigate();await delay(h,230);restored(h);});
test('explicit toggle retains host hiding and leaves every row in place',async t=>{
 const h=await setup(t);const results=h.document.querySelector('.searchResults');const original=[...results.children];const refresh=h.document.getElementById('refresh');
 // Seerr only, then library only, then mixed again: classes on the page, no row moves.
 for(let i=0;i<2;i++){h.toggle();seerrOnly(h);assert.deepEqual([...results.children],original);h.toggle();assert.deepEqual([...results.children],original);h.toggle();restored(h);assert.deepEqual([...results.children],original);assert.equal(h.document.getElementById('refresh'),refresh);}
});
test('removed row is not resurrected',async t=>{const h=await setup(t);h.toggle();h.document.querySelector('.jellyseerr-section').remove();h.input.value='';h.inputEvent();restored(h);assert.equal(h.document.querySelector('.jellyseerr-section'),null);});

test('SEERR-CORE-19: modal refresh reaches the current mounted query', async t => {
 const h=await setup(t); h.searchCalls.length=0;
 await h.JE.jellyseerr.fetchAndRenderResults('film',{skipCache:true});
 assert.equal(h.searchCalls.length,1);assert.equal(h.searchCalls[0][0],'film');assert.equal(h.searchCalls[0][2].skipCache,true);
});
test('SEERR-CORE-19: old query refresh after typing or navigation cannot restart it', async t => {
 const h=await setup(t); h.searchCalls.length=0;h.input.value='new';
 await h.JE.jellyseerr.fetchAndRenderResults('film',{skipCache:true});assert.equal(h.searchCalls.length,0);
 h.input.value='film';h.document.getElementById('searchPage').classList.add('hide');
 await h.JE.jellyseerr.fetchAndRenderResults('film',{skipCache:true});assert.equal(h.searchCalls.length,0);
});

test('a 4K request says that it is on its way without asking Seerr for the search again, and says why when it was not made',async t=>{
 const h=await setup(t);let fail;const said=[];h.JE.toast=text=>said.push(text);h.JE.jellyseerrAPI.shouldShowAdvanced=()=>false;
 h.window.history.replaceState(null,'','#/search?query=film');
 h.JE.jellyseerrAPI.requestMedia=()=>new Promise((resolve,reject)=>{fail=reject;h.answer=resolve;});
 const press=()=>{const popup=h.document.createElement('div');popup.className='jellyseerr-4k-popup';
  popup.innerHTML='<button class="jellyseerr-4k-popup-item" data-action="request4k" data-tmdb-id="42" data-media-type="movie">4K</button>';
  h.document.body.append(popup);popup.querySelector('button').click();return popup;};
 h.searchCalls.length=0;
 press();await flush();h.answer({id:7});await delay(h,1500);
 assert.deepEqual(h.searchCalls,[],'the row stays as it is');assert.deepEqual(said.splice(0),['jellyseerr_toast_4k_requested']);
 press();await flush();fail({status:403,responseJSON:{message:'No 4K'}});await flush();await flush();
 assert.match(said[0],/^jellyseerr_not_requested .*No 4K/);
});

for (const name of ['AbortError','TimeoutError']) test(`search pages that arrived before a page ended with ${name} are not skipped`,async t=>{
 const h=await setup(t);let load;const failed=new Set([3]);
 h.JE.jellyseerrAPI.search=async(_query,page)=>{h.searchCalls.push(page);if(failed.delete(page))throw Object.assign(new Error('stopped'),{name});return {results:[{id:page,mediaType:'movie',title:`Film ${page}`}],page,totalPages:3};};
 h.JE.seamlessScroll={setupInfiniteScroll:(_state,_selector,run)=>{load=run;},cleanupInfiniteScroll(){},cardsNeeded:()=>40};
 // A plain row and plain cards: which pages end up in it is what counts.
 const card=item=>Object.assign(h.document.createElement('div'),{className:'card',textContent:item.title});
 Object.assign(h.JE.jellyseerrUI,{createJellyseerrCard:card,renderJellyseerrResults:results=>{
  h.document.querySelector('.searchResults').insertAdjacentHTML('beforeend','<div class="jellyseerr-section"><div class="itemsContainer"></div></div>');
  h.document.querySelector('.jellyseerr-section .itemsContainer').append(...results.map(card));}});
 h.input.value='films';h.inputEvent();
 for(let i=0;i<40&&!load;i++)await delay(h,50);
 h.searchCalls.length=0;
 await load({pageBudget:2}).catch(()=>{});await load({pageBudget:2});
 const cards=[...h.document.querySelectorAll('.jellyseerr-section .card')].map(card=>card.textContent);
 for(const page of [1,2,3])assert.equal(cards.filter(text=>text.includes(`Film ${page}`)).length,1,`page ${page} is shown once`);
});
