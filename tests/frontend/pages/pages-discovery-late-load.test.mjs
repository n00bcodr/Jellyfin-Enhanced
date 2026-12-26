// The discovery sections load in their own group, often after the navigation that brought the viewer to their
// page (a Person page reached from a Movie's). jellyseerr/discovery/discovery-entry.js, which loads with every
// Seerr page, keeps the records the sections' stale-page check needs from before they loaded; a section created
// later starts from them. Shipped modules on the real core runtime; only the probe section's spec is the test's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createHarness, englishT } from '../helpers/harness.mjs';

const ORIGIN = 'http://jellyfin.test';
const CORE = ['core/navigation.js', 'core/session.js', 'core/lifecycle.js', 'core/dom-observer.js', 'core/ui-kit.js',
  'core/api-client.js', 'enhanced/helpers.js', 'jellyseerr/seerr-status.js', 'jellyseerr/request-manager.js'];
const SEERR = ['jellyseerr/seamless-scroll.js', 'jellyseerr/discovery/discovery-entry.js'];
const DISCOVERY = ['jellyseerr/discovery/discovery-filter-utils.js', 'jellyseerr/discovery/discovery-base.js'];
const DETAIL = id => `<div class="page itemDetailPage" id="${id}"><div class="detailPagePrimaryContent"><div class="detailSection">`
  + `<div class="verticalSection"></div></div></div><div class="detailPageSecondaryContainer" id="${id}-secondary"></div></div>`;

/**
 * A Movie page in view with the core runtime and (when `entryFirst`) the seerr group's discovery entry loaded,
 * then a navigation to a Person page while the Movie page is still showing, then the sections loading.
 * @returns {Promise<{ h: object, found: Promise<HTMLElement|null> }>}
 */
async function lateSections(t, { entryFirst }) {
  const h = createHarness({ html: DETAIL('movie'), url: `${ORIGIN}/web/index.html#/details?id=m1`,
    JE: { internals: {}, pluginConfig: {}, t: englishT }, apiClient: { getCurrentUserId: () => 'user-a', serverId: () => 'server-a', accessToken: () => 'token-a' } });
  let probe = null;
  // The section's cleanup touches the page, so it runs before the page is closed.
  t.after(() => { probe?.cleanup(); h.close(); });
  for (const file of CORE) h.load(file);
  if (entryFirst) for (const file of SEERR) h.load(file);
  const moved = new Promise(resolve => h.window.addEventListener('hashchange', resolve, { once: true }));
  h.window.location.hash = '#/details?id=p1';
  await moved;
  if (!entryFirst) for (const file of SEERR) h.load(file);
  for (const file of DISCOVERY) h.load(file);
  let found;
  const result = new Promise(resolve => { found = resolve; });
  probe = h.JE.discoveryBase.createDiscovery({
    key: 'probe', mode: 'one-shot', logLabel: 'Probe', configKey: 'JellyseerrShowProbeDiscovery',
    getIdFromUrl: h.JE.discoveryBase.idFromDetailUrl,
    renderOneShot: async ({ signal, waitForPageReady }) => { found(await waitForPageReady(signal)); return true; }
  });
  probe.start();
  return { h, found: result };
}

test('a section loaded after the navigation does not take the page left behind for its own', async t => {
  const { h, found } = await lateSections(t, { entryFirst: true });
  let settled = null;
  found.then(element => { settled = element; });
  for (let i = 0; i < 5; i++) await nextTurn();
  assert.equal(settled, null, 'the Movie page, still showing, is the page the navigation started from');
  // The router shows the Person page.
  h.document.getElementById('movie').classList.add('hide');
  h.document.body.insertAdjacentHTML('beforeend', DETAIL('person'));
  assert.equal((await found).id, 'person-secondary');
});

test('a page that was drawn while it was hidden is taken the moment the router shows it, not at the next look', async t => {
  const { h, found } = await lateSections(t, { entryFirst: true });
  h.document.body.insertAdjacentHTML('beforeend', DETAIL('person'));
  const person = h.document.getElementById('person');
  person.classList.add('hide');
  // The section begins to wait with the next frame.
  for (let i = 0; i < 2; i++) await new Promise(resolve => h.window.requestAnimationFrame(resolve));
  let settled = null;
  found.then(element => { settled = element; });
  h.document.getElementById('movie').classList.add('hide');
  person.classList.remove('hide');
  person.dispatchEvent(new h.window.CustomEvent('viewshow', { bubbles: true, detail: {} }));
  for (let i = 0; i < 3; i++) await nextTurn();
  assert.equal(settled?.id, 'person-secondary');
});

test('without those records the same section would have drawn on the page left behind', async t => {
  // What the sections' own listeners could not see before they loaded: the entry loaded after the navigation too.
  const { found } = await lateSections(t, { entryFirst: false });
  assert.equal((await found).id, 'movie-secondary');
});

test('the sections read the address with the entry\'s parsers, and the entry records what their listeners record', t => {
  const h = createHarness({ html: DETAIL('movie'), url: `${ORIGIN}/web/index.html#/list?genreId=g1#jeType=movies`, JE: { t: englishT },
    apiClient: { getCurrentUserId: () => 'user-a', serverId: () => 'server-a', accessToken: () => 'token-a' } });
  t.after(() => h.close());
  for (const file of [...CORE, ...SEERR, ...DISCOVERY]) h.load(file);
  const entry = h.JE.discoveryEntry;
  assert.equal(h.JE.discoveryBase.idFromDetailUrl, entry.idFromDetailUrl);
  assert.equal(h.JE.discoveryBase.idFromListParam, entry.idFromListParam);
  assert.equal(entry.idFromListParam('genreId')(), 'g1');
  // A view shown with the section's own pairs in its address is recorded under the page's address without them.
  const view = h.document.getElementById('movie');
  view.dispatchEvent(new h.window.CustomEvent('viewshow', { bubbles: true }));
  const seen = entry.navigationState();
  assert.equal(seen.shownView, view);
  assert.equal(seen.shownViewHash, '#/list?genreId=g1');
  assert.equal(seen.visibleAtNavigation, null, 'no navigation yet');
});

test('a list page\'s section waits for the list\'s own titles, which would push it out of sight, and does not wait for a list that has none', async t => {
  const LIST = '<div class="page libraryPage" id="list"><div class="itemsContainer"></div></div>';
  const h = createHarness({ html: LIST, url: `${ORIGIN}/web/index.html#/list?genreId=g1`, JE: { t: englishT },
    apiClient: { getCurrentUserId: () => 'user-a', serverId: () => 'server-a', accessToken: () => 'token-a' } });
  t.after(() => h.close());
  // The timers of the wait itself, run by hand: the look at the page and the time after which an empty list is believed.
  const GRACE = 1500, timers = { interval: null, grace: null };
  const { setTimeout: later, setInterval: every } = h.window;
  h.window.setTimeout = (run, ms, ...rest) => ms === GRACE ? (timers.grace = run, 0) : later(run, ms, ...rest);
  h.window.setInterval = (run, ms, ...rest) => ms === 100 ? (timers.interval = run, 0) : every(run, ms, ...rest);
  for (const file of [...CORE, ...SEERR, ...DISCOVERY]) h.load(file);
  const wait = async () => {
    const state = { found: undefined };
    h.JE.discoveryFilter.waitForPageReady(undefined, { type: 'list' }).then(element => { state.found = element; });
    await nextTurn();
    return state;
  };
  const container = h.document.querySelector('.itemsContainer');

  const filled = await wait();
  timers.interval(); await nextTurn();
  assert.equal(filled.found, undefined, 'the page has no titles yet');
  container.innerHTML = '<div class="card"></div>';
  timers.interval(); await nextTurn();
  assert.equal(filled.found, container);

  container.replaceChildren();
  h.document.body.insertAdjacentHTML('beforeend', '<div class="docspinner mdlSpinnerActive"></div>');
  const empty = await wait();
  timers.grace(); await nextTurn();
  assert.equal(empty.found, undefined, 'Jellyfin still loads the list');
  h.document.querySelector('.docspinner').classList.remove('mdlSpinnerActive');
  timers.interval(); await nextTurn();
  assert.equal(empty.found, container, 'a list without titles has its section too');
});
