import test from 'node:test';
import assert from 'node:assert/strict';
import { bootstrapFixture, contractValue } from '../contracts/fixtures.mjs';
import { manifestModules, rawGroups, resolveGroups } from '../helpers/eval-reads.mjs';
import { bootLoader, until } from '../helpers/loader-harness.mjs';

// The scripts of Hidden Content come a good while after the list of what is hidden. Until they have run, the loader takes these titles off the
// page itself (client/src/bootstrap/loader/early-hiding.ts), and they go over every card again.

const card = (id, type = 'Movie', { show, ...data } = {}) => `<div class="card" data-id="${id}" data-type="${type}"${Object.entries(data).map(([name, value]) => ` data-${name}="${value}"`).join('')}>`
  + `<div class="cardText">${show ? `<a class="itemAction" data-id="${show}" data-type="Series">Show</a>` : 'Name'}</div></div>`;
const row = (name, cards, monitor = '') => `<div class="verticalSection ${name}"><h2 class="sectionTitle">${name}</h2><div class="itemsContainer"${monitor && ` data-monitor="${monitor}"`}>${cards}</div></div>`;
const PLAYED = 'videoplayback,markplayed';
/** A row of the plugin Home Screen Sections: all of them follow what is played, and the class says what it shows. */
const pluginRow = (section, cards) => row(`${section} section0`, cards, PLAYED).replace('<div', '<div data-page="1"');
const entry = (ItemId, HideScope = 'global') => [ItemId, { ItemId, HideScope }];

/** Home with these rows, a hidden list and JE's scripts on their way until `arrive()`. */
async function home(t, { html = '', items = [], settings = {}, config = {}, address = '#/home', highlight } = {}) {
  const manifest = manifestModules(), groups = rawGroups();
  const Settings = { Enabled: true, FilterLibrary: true, FilterNextUp: true, FilterContinueWatching: true, ...settings };
  const waiting = [], hidden = contractValue('UserHiddenContent', { Settings, Items: Object.fromEntries(items) });
  const page = bootLoader(t, {
    url: `http://jellyfin.test/web/index.html${address}`, html: `<main>${html}</main>`,
    manifest, groups, real: resolveGroups(manifest, groups).filter(({ id }) => id === 'core' || id === 'hidden-content').flatMap(({ scripts }) => scripts),
    bundle: () => ({ hold: new Promise(resolve => { waiting.push(resolve); }) }),
    beforeLoader: window => {
      window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
      if (!highlight) return;
      // A TV: each card is a control, and Jellyfin has given one the highlight before JE's first answer.
      window.document.documentElement.classList.add('layout-tv');
      for (const each of window.document.querySelectorAll('.card')) each.tabIndex = 0;
      window.document.querySelector(highlight).focus();
    },
    data: () => bootstrapFixture({ PublicConfig: { HiddenContentEnabled: true, ...config }, UserSettings: { Settings: {}, HiddenContent: hidden }, ComponentScripts: manifest,
      ComponentGroups: groups.map(({ id, after = [], modules }) => ({ id, after, modules })) })
  });
  await until(() => waiting.length, 'JE asks for its scripts');
  const isShown = element => { for (let each = element; each; each = each.parentElement) if (page.window.getComputedStyle(each).display === 'none') return false; return true; };
  return Object.assign(page, {
    shown: () => [...page.document.querySelectorAll('.card')].filter(isShown).map(each => each.dataset.id).join(' '),
    /** Something is drawn: no more than the microtasks of the change run before the browser would paint it. */
    async draw(more) { page.document.querySelector('main').insertAdjacentHTML('beforeend', more); for (let i = 0; i < 5; i++) await null; },
    async arrive() { for (const go of waiting) go(); await page.booted(); }
  });
}

test('a hidden title is off the page as soon as the list is there, and one that comes before JE\'s scripts is never drawn', async t => {
  const page = await home(t, { html: row('kept', card('aabb') + card('x')), items: [entry('AA-BB'), entry('show')] });
  assert.equal(page.shown(), 'x', 'what was there before the list');
  await page.draw(row('plugin', card('aabb') + card('e1', 'Episode', { show: 'show' }) + card('e2', 'Episode', { show: 'other' })));
  assert.equal(page.shown(), 'x e2');
  assert.equal(page.plugin.hiddenContent, undefined, 'Hidden Content has not started');
  await page.arrive();
  assert.equal(page.shown(), 'x e2', 'and Hidden Content agrees');
});

test('what is hidden in one row of Home stays everywhere else, before JE\'s scripts are there and after', async t => {
  const page = await home(t, {
    html: row('resume', card('a', 'Movie', { positionticks: 5 }) + card('b', 'Movie', { positionticks: 5 }) + card('c', 'Movie', { positionticks: 5 }), PLAYED)
      + row('next', card('a', 'Episode', { show: 's' }) + card('b', 'Episode', { show: 's' }) + card('c', 'Episode', { show: 's' }), PLAYED) + row('latest', card('a') + card('b') + card('c')),
    items: [entry('a', 'continuewatching'), entry('b', 'nextup'), entry('c', 'homesections')]
  });
  assert.equal(page.shown(), 'b a a b c');
  await page.arrive();
  assert.equal(page.shown(), 'b a a b c');
});

for (const [what, settings, items, shown] of [
  ['the filters of Continue Watching and Next Up are off', { FilterContinueWatching: false, FilterNextUp: false }, [entry('a')], 'a x a x a a x x'],
  ['only the filter of Next Up is off', { FilterNextUp: false }, [entry('a')], 'x a x a x x'],
  ['the filter of the libraries is off', { FilterLibrary: false }, [entry('a')], 'x x x a x'],
  ['a title is hidden in Continue Watching alone', {}, [entry('a', 'continuewatching')], 'x a x a x a x']
]) test(`the rows of Home Screen Sections, where ${what}: the same titles before JE's scripts are there and after`, async t => {
  const page = await home(t, { settings, items, html: pluginRow('ContinueWatching', card('a') + card('x')) + pluginRow('NextUp', card('a') + card('x'))
    + pluginRow('ContinueWatchingNextUp', card('a', 'Movie', { positionticks: 5 }) + card('a') + card('x')) + pluginRow('LatestMovies', card('a') + card('x')) });
  assert.equal(page.shown(), shown);
  await page.arrive();
  assert.equal(page.shown(), shown);
});

for (const [what, rows, hidden, next] of [
  ['the next one of its row', ['a b c', 'd'], 'b', 'c'], ['the one after a hidden one', ['a b c d'], 'b c', 'd'], ['the last one before it, at the end of a row', ['a b c', 'd'], 'b c', 'a'],
  ['the next row, where all of its own are hidden', ['x', 'b c', 'd e'], 'b c', 'd'], ['the row above, where nothing comes after it', ['x y', 'b'], 'b', 'y']
]) test(`on a TV the highlight is on a title that turns out to be hidden: it goes to ${what}`, async t => {
  const page = await home(t, { html: rows.map(ids => row('list', ids.split(' ').map(id => card(id)).join(''))).join(''), items: hidden.split(' ').map(id => entry(id)), highlight: '[data-id="b"]' });
  assert.equal(page.document.activeElement.dataset.id, next);
  await page.arrive();
  assert.equal(page.document.activeElement.dataset.id, next);
});

for (const [what, options, shown] of [
  ['the filter of the libraries is off', { settings: { FilterLibrary: false } }, 'a x'],
  ['the user has switched hiding off', { settings: { Enabled: false } }, 'a x'],
  ['the administrator has', { config: { HiddenContentEnabled: false } }, 'a x'],
  ['a search, which has a filter of its own', { address: '#/search', settings: { FilterSearch: false } }, 'a x'],
  ['nothing is hidden', { items: [] }, 'a x'],
  ['a hidden title that is not in the library, and so has no id', { items: [entry('')] }, 'a x'],
  ['a library', { address: '#/movies?topParentId=l' }, 'x']
]) test(`${what}: the page shows ${shown}`, async t => {
  const page = await home(t, { html: row('list', card('a') + card('x')), items: [entry('a')], ...options });
  assert.equal(page.shown(), shown);
  await page.arrive();
  assert.equal(page.shown(), shown);
});

test('a user who comes before JE\'s scripts are there does not lose the titles of the one before', async t => {
  const page = await home(t, { items: [entry('a')] });
  page.setUser('user-b');
  await page.draw(row('list', card('a')));
  assert.equal(page.shown(), 'a');
});
