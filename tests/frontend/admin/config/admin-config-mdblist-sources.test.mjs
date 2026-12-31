// je-test: with admin-bare-2
// The MDBList "Configure ratings shown" list and its linked copy on the Services tab (upstream 782a8364): both lists
// carry the saved ticks and order, an edit in either one is what Save writes, and the card is a group like the others.
// Driven through the generated page, as the dashboard runs it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { settle, sharePage } from '../../helpers/admin-config-page.mjs';
import { advance } from '../../helpers/runtime/clock.mjs';

const MAIN = 'mdblistRatingsSourcesAdmin';
const COPY = 'mdblistRatingsSourcesAdmin--mirror';

const shown = sharePage();
async function boot(t, saved) {
  const h = await shown(t, { saved });
  const list = id => h.document.getElementById(id);
  const rows = id => [...list(id).querySelectorAll('.je-quality-cat-admin-row')];
  /** The list as `key` or `key*` (ticked), in its order. */
  const read = id => rows(id).map(r => r.dataset.sourceKey + (r.querySelector('.je-mdblist-source-toggle').checked ? '*' : ''));
  const row = (id, key) => rows(id).find(r => r.dataset.sourceKey === key);
  const save = async () => {
    h.document.querySelector('#JellyfinEnhancedForm').dispatchEvent(new h.window.Event('submit', { bubbles: true, cancelable: true }));
    await settle(h.window, 120);
    assert.deepEqual(h.calls.patches.map(p => Object.keys(p.Changes)), [['MdblistRatingsSources']], 'one save');
    return h.server.config.MdblistRatingsSources;
  };
  return { h, list, read, row, save };
}

const SAVED = { MdblistRatingsEnabled: true, MdblistRatingsSources: 'imdb,tmdb' };
const EXPECTED = ['imdb*', 'tmdb*', 'tomatoes', 'popcorn', 'trakt', 'metacritic', 'metacriticuser', 'letterboxd', 'rogerebert', 'myanimelist', 'master'];

test('MDBList ratings list: the Services tab copy shows the saved ticks and order, like the card', async t => {
  const { list, read } = await boot(t, SAVED);
  assert.ok(list(COPY), 'the Services tab has its copy');
  assert.deepEqual(read(MAIN), EXPECTED);
  assert.deepEqual(read(COPY), EXPECTED);
});

test('MDBList ratings list: a tick changed on the Services tab reaches the card and Save', async t => {
  const { h, read, row, save } = await boot(t, SAVED);
  const box = row(COPY, 'imdb').querySelector('.je-mdblist-source-toggle');
  box.checked = false;
  box.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  await settle(h.window);
  assert.deepEqual(read(MAIN).slice(0, 2), ['imdb', 'tmdb*']);
  assert.equal(await save(), 'tmdb');
});

test('MDBList ratings list: an arrow on the Services tab reorders both lists, and Save keeps that order', async t => {
  const { h, read, row, save } = await boot(t, SAVED);
  row(COPY, 'tmdb').querySelector('.je-cat-up').click();
  await settle(h.window);
  assert.deepEqual(read(COPY).slice(0, 2), ['tmdb*', 'imdb*']);
  assert.deepEqual(read(MAIN), read(COPY), 'the card follows');
  assert.equal(row(COPY, 'tmdb').querySelector('.je-cat-up').disabled, true, 'the copy\'s arrows are refreshed at the ends');
  assert.equal(await save(), 'tmdb,imdb');
});

test('MDBList ratings list: an edit on the card reaches the Services tab copy', async t => {
  const { h, read, row } = await boot(t, SAVED);
  row(MAIN, 'imdb').querySelector('.je-cat-down').click();
  const box = row(MAIN, 'trakt').querySelector('.je-mdblist-source-toggle');
  box.checked = true;
  box.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  await settle(h.window);
  assert.deepEqual(read(MAIN).slice(0, 5), ['tmdb*', 'imdb*', 'tomatoes', 'popcorn', 'trakt*']);
  assert.deepEqual(read(COPY), read(MAIN));
});

test('MDBList ratings list: "Configure ratings shown" is a group like its neighbours, on the card and its copy', async t => {
  const { list } = await boot(t, SAVED);
  for (const id of [MAIN, COPY]) {
    const group = list(id).closest('details');
    assert.ok(group.classList.contains('jea-group'), id);
    assert.equal(group.querySelector(':scope > summary').textContent, 'Configure ratings shown');
    assert.equal(list(id).closest('.je-details-section'), null, id);
  }
});

// Upstream b18e5a18 (#1120): each row has a scale dropdown, saved as MdblistRatingsSourceScales; Default is not saved.
test('MDBList ratings list: each row loads its saved scale, a change on the Services tab reaches the card, and Save writes the overrides', async t => {
  const { h, row } = await boot(t, { ...SAVED, MdblistRatingsSourceScales: 'imdb:10,trakt:7' });
  const scale = (id, key) => row(id, key).querySelector('.je-mdblist-source-scale');
  assert.deepEqual([...scale(MAIN, 'imdb').options].map(o => o.value), ['', '100', '10', '5']);
  assert.deepEqual([scale(MAIN, 'imdb').value, scale(COPY, 'imdb').value, scale(MAIN, 'trakt').value], ['10', '10', ''], 'an unknown scale reads as Default');
  scale(COPY, 'tmdb').value = '5';
  scale(COPY, 'tmdb').dispatchEvent(new h.window.Event('change', { bubbles: true }));
  await settle(h.window);
  assert.equal(scale(MAIN, 'tmdb').value, '5');
  h.document.querySelector('#JellyfinEnhancedForm').dispatchEvent(new h.window.Event('submit', { bubbles: true, cancelable: true }));
  await settle(h.window, 120);
  assert.equal(h.calls.puts.length, 1, 'one save');
  assert.equal(h.calls.puts[0].MdblistRatingsSourceScales, 'imdb:10,tmdb:5');
});

// '' means every source, so one a later version adds is shown too; the list of all of today's sources would leave it out.
test('MDBList ratings list: with every source ticked again in the built-in order, all sources are stored, not a list of them', async t => {
  const { h, row } = await boot(t, { MdblistRatingsEnabled: true, MdblistRatingsSources: '' });
  const tick = async (key, on) => {
    const box = row(MAIN, key).querySelector('.je-mdblist-source-toggle');
    box.checked = on;
    box.dispatchEvent(new h.window.Event('change', { bubbles: true }));
    h.document.querySelector('#JellyfinEnhancedForm').dispatchEvent(new h.window.Event('submit', { bubbles: true, cancelable: true }));
    await settle(h.window, 120);
    return h.server.config.MdblistRatingsSources;
  };
  assert.equal(await tick('imdb', false), 'tmdb,tomatoes,popcorn,trakt,metacritic,metacriticuser,letterboxd,rogerebert,myanimelist,master');
  assert.equal(await tick('imdb', true), '');
  row(MAIN, 'tomatoes').querySelector('.je-cat-up').click();
  assert.match(await tick('imdb', true), /^tomatoes,tmdb,popcorn,imdb,/, 'an order of one\'s own is stored');
});

// #5693: with MDBList Ratings off no row of ratings is shown; the scales still count for poster tags.
async function withScalesOnPosters(t, saved) {
  const page = await boot(t, { ...SAVED, MdblistRatingsScaleOnPosters: true, ...saved });
  const { h, list } = page;
  const change = async (box, on) => { box.checked = on; box.dispatchEvent(new h.window.Event('change', { bubbles: true })); await settle(h.window); };
  /** How many ticks, arrows up, arrows down and scales can be used, and what the list asks for. */
  const usable = id => [...['.je-mdblist-source-toggle', '.je-cat-up', '.je-cat-down', '.je-mdblist-source-scale'].map(part => [...list(id).querySelectorAll(part)].filter(control => !control.disabled).length),
    ...[...list(id).parentElement.querySelectorAll('.dep-hint-text')].map(hint => hint.textContent)];
  return { ...page, change, usable, turn: on => change(h.document.getElementById('mdblistRatingsEnabled'), on) };
}

test('MDBList ratings list: while MDBList Ratings is off the ticks and the order are held, and the scales are not', async t => {
  const { h, row, turn, usable } = await withScalesOnPosters(t, { MdblistRatingsEnabled: false });
  const both = () => [usable(MAIN), usable(COPY)];
  const held = [0, 0, 0, 11, 'Enable "Enable MDBList Ratings" to configure'];
  assert.deepEqual(both(), [held, held]);
  const scale = row(COPY, 'tmdb').querySelector('.je-mdblist-source-scale');
  scale.value = '5';
  scale.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  assert.equal(row(MAIN, 'tmdb').querySelector('.je-mdblist-source-scale').value, '5');
  assert.deepEqual(both(), [held, held], 'a scale brings no arrow back');
  await turn(true);
  assert.deepEqual(both(), [[11, 10, 10, 11], [11, 10, 10, 11]]);
  await turn(false);
  assert.deepEqual(both(), [held, held]);
});

test('MDBList ratings list: that a list without a tick is not saved is told, with MDBList Ratings on and off', async t => {
  const { h, list, row, change, turn } = await withScalesOnPosters(t, { MdblistRatingsSources: 'imdb' });
  /** Said by the save, or beside each list. */
  const told = () => [h.document.getElementById('jeChangesText'), list(MAIN), list(COPY)].map(place => /No MDBList rating sources are ticked/.test(place.textContent));
  const tick = on => change(row(MAIN, 'imdb').querySelector('.je-mdblist-source-toggle'), on);
  await tick(false);
  await advance(600);
  assert.deepEqual(told(), [true, false, false], 'on');
  await turn(false);
  await advance(600);
  assert.deepEqual(told(), [false, true, true], 'off');
  await turn(true);
  await tick(true);
  await advance(600);
  assert.deepEqual([...told(), h.server.config.MdblistRatingsSources], [false, false, false, 'imdb']);
});

// #5704: the ticks and the order are read by the ratings row alone, and the scales by the row and by poster tags.
test('MDBList ratings list: while the row on item details is off the ticks and the order are held too, and the scales unless poster tags use them', async t => {
  const { h, list, row, change, turn, usable } = await withScalesOnPosters(t, { MdblistRatingsShowOnItemDetails: true });
  const turnRow = on => change(h.document.getElementById('mdblistRatingsShowOnItemDetails'), on);
  const turnPosters = on => change(h.document.getElementById('mdblistRatingsScaleOnPosters'), on);
  const both = () => [usable(MAIN), usable(COPY)];
  const free = [11, 10, 10, 11], ROW = 'Enable "Show Ratings Row on Item Details" to configure', RATINGS = 'Enable "Enable MDBList Ratings" to configure';
  await turnRow(false);
  assert.deepEqual(both(), [[0, 0, 0, 11, ROW], [0, 0, 0, 11, ROW]], 'the row off');
  await turnPosters(false);
  assert.deepEqual(both(), [[0, 0, 0, 0, ROW], [0, 0, 0, 0, ROW]], 'the row and the poster tags off');
  await turn(false);
  assert.deepEqual(both(), [[0, 0, 0, 0, RATINGS], [0, 0, 0, 0, RATINGS]], 'all off');
  await turn(true);
  await turnRow(true);
  assert.deepEqual(both(), [free, free], 'the row on');
  // A list without a tick can no longer be repaired then, so the save does not ask for it.
  await change(row(MAIN, 'imdb').querySelector('.je-mdblist-source-toggle'), false);
  await change(row(MAIN, 'tmdb').querySelector('.je-mdblist-source-toggle'), false);
  await turnRow(false);
  await advance(600);
  assert.deepEqual([h.document.getElementById('jeChangesText'), list(MAIN)].map(place => /No MDBList rating sources are ticked/.test(place.textContent)), [false, true]);
  assert.deepEqual([h.server.config.MdblistRatingsSources, h.server.config.MdblistRatingsShowOnItemDetails], ['imdb,tmdb', false], 'the stored list stays');
});
