import test from 'node:test';
import assert from 'node:assert/strict';
import { bootstrapFixture, contractValue } from '../contracts/fixtures.mjs';
import { manifestModules, rawGroups, resolveGroups } from '../helpers/eval-reads.mjs';
import { BOOT_MODULES, bootLoader, until } from '../helpers/loader-harness.mjs';

// While Jellyfin's first posters are on their way the features of JE start one by one (client/src/bootstrap/loader/first-view.ts,
// component-loader.ts). Another user who comes in the middle of that gets each of them once, and none late. Whoever has titles
// hidden or guarded does not wait for the posters.

const START = 'fake/start.js';
/** jsdom has none. */
class MessageChannel {
  port1 = {};
  port2 = { postMessage: data => { setTimeout(() => this.port1.onmessage({ data }), 0); } };
}
const turns = async count => { for (let i = 0; i < count; i++) await new Promise(resolve => { setTimeout(resolve, 0); }); };

/** Home without a poster yet. The browser has time left over until `busy` says no; `modules` is what the last module of the boot does. */
function home(t, module, { busy = false, ...options } = {}) {
  const state = { busy }, waiting = [];
  const page = bootLoader(t, { url: 'http://jellyfin.test/web/index.html#/home', html: '<main></main>', MessageChannel, manifest: [...BOOT_MODULES, START], modules: { [START]: JE => module(JE, page, state) }, ...options });
  page.window.requestIdleCallback = (run, limit) => {
    const go = () => run({ didTimeout: !!limit?.timeout, timeRemaining: () => (state.busy ? 0 : 100) });
    if (!state.busy) queueMicrotask(go); else if (limit?.timeout) setTimeout(go, limit.timeout); else waiting.push(go);
    return 1;
  };
  return Object.assign(page, {
    showPoster() { const card = page.document.createElement('div'); card.className = 'card'; page.document.querySelector('main').append(card); }
  });
}

test('a user who comes while the features are being started: each is started once', async t => {
  const started = [];
  const page = home(t, (JE, { switchUser }, state) => {
    JE.initializeEnhancedScript = () => { started.push('enhanced'); state.busy = true; switchUser('user-b'); };
    JE.initializeColoredRatings = () => { started.push(`ratings of ${page.user}`); };
  }, { publicConfig: { ColoredRatingsEnabled: true } });
  await until(() => started.length > 0 && page.hostRequests.filter(path => String(path).endsWith('/bootstrap')).length > 1, 'the answer for the second user');
  await turns(60);
  assert.deepEqual(started, ['enhanced'], 'the rest waits for the posters as before');
  page.showPoster();
  await page.booted();
  await turns(60);
  assert.deepEqual(started, ['enhanced', 'ratings of user-b']);
});

test('a user who comes while JE\'s code runs may guard titles: the features do not wait for the posters then', async t => {
  const started = [];
  let waited;
  const page = home(t, (JE, { setUser }, state) => {
    // Set while features are started one by one beside the posters.
    JE.initializeEnhancedScript = () => { started.push('enhanced'); waited = JE.loader.starting(); };
    JE.initializeHiddenContent = () => { started.push(`hidden content of ${page.user}`); };
    state.busy = true;
    setUser('user-b');
  }, { publicConfig: { HiddenContentEnabled: true } });
  await until(() => started.length === 2, 'the features, without a poster on the page');
  assert.equal(page.document.querySelector('.card'), null);
  assert.deepEqual(started, ['enhanced', 'hidden content of user-b']);
  assert.equal(waited, null, 'in one go, not once the posters had their time');
});

// The server leaves a hidden title out of its answers. What is on the page all the same (a row Jellyfin kept, or one of another
// plugin) stands there until JE knows the list: from then on the loader hides it, and soon after Hidden Content itself.
for (const scope of ['global', 'homesections']) test(`a cold start of Home with titles hidden ${scope === 'global' ? 'everywhere' : 'from its rows'}: Continue Watching and Next Up lose them without a wait for the posters`, async t => {
  const card = (id, type, more = '') => `<div class="card" data-id="${id}" data-type="${type}"${more}><div class="cardBox"></div></div>`;
  const row = (kind, title, cards) => `<div class="verticalSection ${kind}"><h2 class="sectionTitle">${title}</h2><div class="itemsContainer" data-monitor="videoplayback,markplayed">${cards}</div></div>`;
  const resume = card('film', 'Movie', ' data-positionticks="5"') + card('x', 'Movie'), next = card('episode', 'Episode') + card('y', 'Episode');
  const manifest = manifestModules(), groups = rawGroups();
  const hidden = contractValue('UserHiddenContent', { Settings: { Enabled: true, FilterLibrary: true, FilterNextUp: true, FilterContinueWatching: true }, Items: { film: { ItemId: 'film', HideScope: scope }, episode: { ItemId: 'episode', HideScope: scope } } });
  const opened = performance.now(), since = () => performance.now() - opened;
  let arrive;
  const page = home(t, () => {}, {
    // The browser has no time left over and has not drawn the posters yet: whoever hides nothing waits here.
    busy: true, html: `<main>${row('continuewatching', 'Continue Watching', resume)}${row('nextup', 'Next Up', next)}</main>`,
    manifest, groups, real: resolveGroups(manifest, groups).filter(({ id }) => id === 'core' || id === 'hidden-content').flatMap(({ scripts }) => scripts), modules: {},
    bundle: () => ({ hold: new Promise(resolve => { arrive = resolve; }) }),
    beforeLoader: window => { window.requestAnimationFrame = () => 1; window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }; },
    data: () => bootstrapFixture({ PublicConfig: { HiddenContentEnabled: true, RemoveContinueWatchingEnabled: true }, UserSettings: { Settings: {}, HiddenContent: hidden }, ComponentScripts: manifest,
      ComponentGroups: groups.map(({ id, after = [], modules }) => ({ id, after, modules })) })
  });
  const isShown = element => { for (let each = element; each; each = each.parentElement) if (page.window.getComputedStyle(each).display === 'none') return false; return true; };
  const shown = () => [...page.document.querySelectorAll('.card')].filter(isShown).map(each => each.dataset.id).join(' ');
  while (!arrive && since() < 5000) await turns(1);
  assert.deepEqual([page.asked.length, page.asked[0].split(',').slice(0, 2)], [1, ['core', 'hidden-content']], 'both come together');
  const states = new Set([shown()]);
  arrive();
  while (!page.plugin.hiddenContent && since() < 5000) { await turns(1); states.add(shown()); }
  assert.deepEqual([...states], ['x y'], 'gone before the scripts are there, and never back');
  // Counted from the opening of the page. The server and the modules take no time here: what is left are the loader's own waits for a
  // browser with nothing to do, 100 ms each. (A module that takes time can bring two more: bootstrap-loader-rewrite.test.mjs.)
  assert.ok(since() < 300, `${Math.round(since())} ms`);
  // Jellyfin draws the rows again: nothing but the microtasks of the change runs before the browser would paint them.
  await page.booted();
  const rows = page.document.querySelectorAll('.itemsContainer');
  rows[0].innerHTML = resume; rows[1].innerHTML = next;
  for (let i = 0; i < 5; i++) await null;
  assert.equal(shown(), 'x y');
});
