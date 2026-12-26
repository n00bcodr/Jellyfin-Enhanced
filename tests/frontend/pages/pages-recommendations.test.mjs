import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness, plain} from '../helpers/harness.mjs';
import { nameless } from '../helpers/names.mjs';
function setup(t, fetch, genre = async()=>[]) {
  const h=createHarness({JE:{discoveryFilter:{fetchWithManagedRequest:fetch},jellyseerrAPI:{fetchGenreSlider:genre}}});
  t.after(()=>h.close()); h.load('jellyseerr/recommendations/recommendations-data.js');
  return {...h,P:h.JE.internals.recommendationsPage};
}
function setupTiles(t, fetch) {
  const h=setup(t,fetch);
  h.JE.escapeHtml=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  h.load('core/ui-kit.js');h.load('jellyseerr/recommendations/recommendations-catalog.js');h.load('jellyseerr/recommendations/recommendations-render.js');
  return h;
}
// Upstream 83510ea1: dragging a genre, studio or network row with the mouse must not open the tile under the cursor.
function setupCategoryRow(t, kind = 'movie', tv = false) {
  const h = setupTiles(t, async () => ({}));
  if (tv) h.document.documentElement.classList.add('layout-tv');
  const opened = [];
  h.P.showCategoryPage = async key => { opened.push(key); };
  const items = [{id: 1, name: 'First', backdrops: []}, {id: 2, name: 'Second', backdrops: []}];
  const row = kind === 'movie'
    ? h.P.createGenreTileRow('Genres', items, kind)
    : h.P.createTileRow('Studios', items, kind);
  h.document.body.appendChild(row);
  const tiles = row.querySelectorAll('.cardImageContainer');
  const pointer = (type, target, options = {}) => target.dispatchEvent(Object.assign(
    new h.window.Event(type, {bubbles: true}),
    {pointerType: 'mouse', pointerId: 1, button: 0, clientX: 0, clientY: 0, ...options}
  ));
  const click = (target, options = {}) => target.dispatchEvent(new h.window.MouseEvent('click', {
    bubbles: true, cancelable: true, detail: 1, clientX: 0, clientY: 0, ...options
  }));
  return {...h, opened, tiles, pointer, click};
}

test('category rows suppress clicks after mouse drags, including across tiles and back to the start', t => {
  for (const kind of ['movie', 'studio', 'network']) {
    const {opened, tiles, pointer, click} = setupCategoryRow(t, kind);
    pointer('pointerdown', tiles[0]);
    pointer('pointermove', tiles[1], {clientX: 40});
    pointer('pointermove', tiles[1], {clientX: 0});
    assert.equal(click(tiles[1]), false);
    assert.deepEqual(opened, []);

    pointer('pointerdown', tiles[0]);
    assert.equal(click(tiles[0], {clientX: 40}), false);
    assert.deepEqual(opened, []);
  }
});

test('category rows preserve small mouse movements, subsequent clicks and keyboard activation', t => {
  const {opened, tiles, pointer, click} = setupCategoryRow(t);
  pointer('pointerdown', tiles[0]);
  pointer('pointermove', tiles[0], {clientX: 4, clientY: 3});
  click(tiles[0], {clientX: 4, clientY: 3});
  pointer('pointerdown', tiles[0]);
  pointer('pointermove', tiles[0], {clientX: 40});
  click(tiles[0], {clientX: 40});
  pointer('pointerdown', tiles[1]);
  click(tiles[1]);
  click(tiles[0], {detail: 0});
  assert.deepEqual(opened, ['genre-movie-1', 'genre-movie-2', 'genre-movie-1']);
});

test('on the TV layout category tiles are remote stops with a focus ring opened by OK; elsewhere they are Tab stops opened by Enter', t => {
  for (const kind of ['movie', 'studio']) {
    const {opened, document} = setupCategoryRow(t, kind, true);
    const cards = document.querySelectorAll('.card');
    assert.ok([...cards].every(card => card.matches('.focusable.show-focus') && card.tabIndex === 0));
    cards[1].dispatchEvent(new document.defaultView.KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    cards[0].dispatchEvent(new document.defaultView.KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true}));
    assert.deepEqual(opened, [kind === 'movie' ? 'genre-movie-2' : 'studio-2']);
  }
  const {opened, document} = setupCategoryRow(t);
  const card = document.querySelector('.card');
  assert.equal(card.matches('.focusable, .show-focus'), false);
  assert.equal(card.tabIndex, 0);
  card.dispatchEvent(new document.defaultView.KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
  assert.deepEqual(opened, ['genre-movie-1']);
});

test('category rows leave touch clicks alone and discard cancelled mouse gestures', t => {
  const {opened, tiles, pointer, click} = setupCategoryRow(t);
  pointer('pointerdown', tiles[0], {pointerType: 'touch'});
  pointer('pointermove', tiles[0], {pointerType: 'touch', clientX: 40});
  click(tiles[0], {clientX: 40});
  pointer('pointerdown', tiles[0]);
  pointer('pointermove', tiles[0], {clientX: 40});
  pointer('pointercancel', tiles[0]);
  click(tiles[0]);
  assert.deepEqual(opened, ['genre-movie-1', 'genre-movie-1']);
});

test('media rows keep opening their cards after a mouse drag: only the category tile rows are guarded', t => {
  const h = setupTiles(t, async () => ({}));
  let clicks = 0;
  h.JE.discoveryFilter.createCardsFragment = () => { const f = h.document.createDocumentFragment(); const card = h.document.createElement('div'); card.className = 'card'; card.addEventListener('click', () => clicks++); f.appendChild(card); return f; };
  const row = h.P.createMediaRow('Trending', [{id: 1}]);
  h.document.body.appendChild(row);
  const card = row.querySelector('.card');
  card.dispatchEvent(Object.assign(new h.window.Event('pointerdown', {bubbles: true}), {pointerType: 'mouse', pointerId: 1, button: 0, clientX: 0, clientY: 0}));
  card.dispatchEvent(Object.assign(new h.window.Event('pointermove', {bubbles: true}), {pointerType: 'mouse', pointerId: 1, clientX: 40, clientY: 0}));
  card.dispatchEvent(new h.window.MouseEvent('click', {bubbles: true, cancelable: true, detail: 1, clientX: 40}));
  assert.equal(clicks, 1);
});
test('recommendations preserve successful categories when neighboring categories fail or are empty',async t=>{
  const calls=[]; const h=setup(t,async(path,scope,opts)=>{calls.push({path,scope,opts}); if(path.startsWith('/bad')) throw Error('offline'); return path.startsWith('/good')?{results:[{id:1}]}:{};});
  h.P.ROWS=[{path:'/good'},{path:'/bad'},{path:'/empty'}]; const controller=new AbortController();
  const rows=await h.P.fetchAllRows(controller.signal);
  assert.deepEqual(plain(rows.map(x=>x.results)),[[{id:1}],[],[]]);
  assert.equal(calls.length,3); for(const call of calls){assert.equal(call.scope,'recommendations');assert.equal(call.opts.signal,controller.signal);assert.ok(call.path.endsWith('?page=1'));}
});
test('recommendations studio and network catalogs have unique numeric ids and TMDB logo paths',t=>{
  const h=setup(t,async()=>({}));h.load('jellyseerr/recommendations/recommendations-catalog.js');
  for(const items of [h.P.STUDIOS,h.P.NETWORKS]){
    assert.ok(items.length>0);assert.equal(new Set(items.map(item=>item.id)).size,items.length);
    for(const item of items){assert.equal(typeof item.id,'number');assert.ok(Number.isFinite(item.id));assert.match(item.logo,/^\/[A-Za-z0-9]+\.(png|svg)$/);}
  }
});
test('recommendations tiles render lazy catalog logos without requests and keep text when a logo is missing',async t=>{
  const calls=[];const h=setupTiles(t,async(...args)=>{calls.push(args);return {};});
  for(const [kind,catalog] of [['studio',h.P.STUDIOS],['network',h.P.NETWORKS]]){
    const items=[...catalog,{id:999,name:'No logo'}];const row=h.P.createTileRow(kind,items,kind);h.document.body.appendChild(row);
    const tiles=row.querySelectorAll('.je-recommendations-tile');assert.equal(tiles.length,items.length);
    catalog.forEach((item,i)=>{
      const images=tiles[i].querySelectorAll('img');assert.equal(images.length,1);const img=images[0];
      assert.equal(img.className,'je-tile-logo');assert.equal(img.src,`https://image.tmdb.org/t/p/w300${item.logo}`);assert.equal(img.loading,'lazy');
      assert.equal(tiles[i].querySelector('.je-tile-fallback-text'),null);
    });
    const textTile=tiles[tiles.length-1];assert.equal(textTile.querySelector('img'),null);assert.equal(textTile.querySelector('.je-tile-fallback-text').textContent,'No logo');
  }
  await Promise.resolve();assert.deepEqual(calls,[]);
});
test('recommendations tiles can be reached and opened from the keyboard on every layout',t=>{
  const h=setupTiles(t,async()=>({}));const opened=[];h.P.showCategoryPage=async key=>{opened.push(key);};
  for(const row of [h.P.createTileRow('Studios',[{id:1,name:'Pixar',logo:'/logo.png'}],'studio'),h.P.createGenreTileRow('Genres',[{id:5,name:'Comedy',backdrops:[]}],'tv')]){
    h.document.body.appendChild(row);const tile=row.querySelector('.card');assert.equal(tile.tabIndex,0);assert.equal(tile.getAttribute('role'),'link');assert.deepEqual(nameless(row),[]);
    tile.dispatchEvent(new h.window.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
  }
  assert.deepEqual(opened,['studio-1','genre-tv-5']);
});
test('recommendations failed logos restore fallback spans and HTML names remain text',t=>{
  const h=setupTiles(t,async()=>({}));const name='<b>x</b> & "Studio"';
  for(const kind of ['studio','network']){
    const row=h.P.createTileRow(kind,[{id:1,name,logo:'/logo.png'},{id:2,name}],kind);h.document.body.appendChild(row);
    const images=row.querySelectorAll('.je-tile-image');const img=images[0].querySelector('img.je-tile-logo');assert.ok(img);
    assert.equal(images[0].querySelector('.je-tile-fallback-text'),null);img.dispatchEvent(new h.window.Event('error'));
    for(const image of images){
      assert.equal(image.querySelector('img'),null);assert.equal(image.querySelector('b'),null);assert.equal(image.children.length,1);
      const fallback=image.querySelector('span.je-tile-fallback-text');assert.ok(fallback);assert.equal(fallback.textContent,name);
    }
  }
});
test('recommendation genre caches separate media types and gracefully handle failures',async t=>{
  const calls=[];const h=setup(t,async()=>({}),async type=>{calls.push(type);if(type==='tv')throw Error('offline');return [{id:1,name:'Comedy',backdrops:[]}];});
  assert.deepEqual(plain(await h.P.fetchGenreSlider('movie')),[{id:1,name:'Comedy',backdrops:[]}]);
  assert.equal(await h.P.fetchGenreSlider('tv'),null);await h.P.fetchGenreSlider('movie');await h.P.fetchGenreSlider('tv');
  assert.deepEqual(calls,['movie','tv']);
});
test('recommendations standalone navigation preserves host lifecycle, prevents duplicate mounts and aborts on leave',t=>{
  const h=setup(t,async()=>({}));h.JE.pluginConfig={RecommendationsPageEnabled:true};h.JE.t=key=>key;
  h.document.body.innerHTML='<div class="mainAnimatedPages"><div id="home" class="mainAnimatedPage"></div></div>';
  const home=h.document.querySelector('#home');const events=[];home.addEventListener('viewhide',()=>events.push('hide'));home.addEventListener('viewshow',()=>events.push('show'));
  let renders=0;h.P.renderInto=container=>{renders++;container.textContent='Recommendations';};h.P.hideCategoryPage=()=>{};
  h.load('jellyseerr/recommendations/recommendations-page.js');
  h.P.showPage();h.P.showPage();assert.equal(renders,1);assert.equal(home.classList.contains('hide'),true);
  assert.equal(h.window.location.hash,'#/recommendations');assert.equal(h.document.querySelectorAll('#je-recommendations-page').length,1);
  const controller=new AbortController();h.P.state.currentAbortController=controller;h.P.hidePage();
  assert.equal(controller.signal.aborted,true);assert.equal(home.classList.contains('hide'),false);assert.deepEqual(events,['hide','show']);
  assert.equal(h.P.state.pageVisible,false);
});
test('recommendations disabled standalone page leaves current host untouched',t=>{
  const h=setup(t,async()=>({}));h.JE.pluginConfig={RecommendationsPageEnabled:false};h.JE.t=key=>key;h.P.renderInto=()=>{throw Error('must not render');};
  h.load('jellyseerr/recommendations/recommendations-page.js');h.P.showPage();assert.equal(h.document.querySelector('#je-recommendations-page'),null);
});
