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
const SEERR = ['jellyseerr/seamless-scroll.js', 'jellyseerr/discovery/discovery-address.js', 'jellyseerr/discovery/discovery-entry.js'];
const DISCOVERY = ['discovery-styles', 'discovery-busy', 'discovery-menu', 'discovery-roles', 'discovery-section', 'discovery-filters',
  'discovery-filter-panel', 'discovery-filter-utils', 'discovery-base'].map(name => `jellyseerr/discovery/${name}.js`);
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
