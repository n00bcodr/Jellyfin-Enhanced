import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOT_MODULES, bootLoader, until } from '../helpers/loader-harness.mjs';

// Until the first posters are on the screen JE runs nothing of its own (client/src/bootstrap/loader/first-view.ts `posters`). Its strings and its code
// come meanwhile: the scripts only define functions. Users with hidden or guarded titles get JE before the posters.

const START = 'fake/start.js', DETAILS = 'fake/details-1.js';
/** jsdom has none. */
class MessageChannel {
  port1 = {};
  port2 = { postMessage: data => { setTimeout(() => this.port1.onmessage({ data }), 0); } };
}
/** In small steps: `until` lets the tests' clock jump past JE's own limits. */
const turns = count => new Promise(resolve => { const next = left => (left ? setTimeout(next, 0, left - 1) : resolve()); next(count); });

/** An address opened with a saved sign-in, on a browser that has time left over whenever it is asked. */
function open(t, { address = '#/home', ...options } = {}) {
  const page = bootLoader(t, { url: `http://jellyfin.test/web/index.html${address}`, html: '<main></main>', MessageChannel, manifest: [...BOOT_MODULES, START, DETAILS],
    groups: [{ id: 'details', modules: [DETAILS] }], stored: {}, scriptTiming: { transferSize: 0, encodedBodySize: 26000 }, ...options });
  const opened = Date.now();
  return Object.assign(page, {
    /** What JE has asked for beyond its configuration and the check of it, prefetches included. */
    came: () => [...page.scripts.map(script => new URL(script.src).pathname), ...[...page.document.head.querySelectorAll('link')].map(link => new URL(link.href).pathname)]
      .map(path => path.split('/').at(-1)).filter(name => name !== 'splashscreen.js' && name !== 'bootstrap.js'),
    showPoster(name = 'card') { const card = page.document.createElement('div'); card.className = name; page.document.querySelector('main').append(card); },
    frame: () => new Promise(resolve => { page.window.requestAnimationFrame(resolve); }),
    waited: () => Date.now() - opened
  });
}

test('while Jellyfin builds the first posters of Home JE\'s strings and code come, and nothing of it runs before they are drawn', async t => {
  const page = open(t);
  await turns(20);
  assert.deepEqual(page.came().sort(), ['bundle.js', 'translations.js'], 'before the sign-in');
  page.signIn();
  await turns(40);
  assert.ok(page.waited() < 900, 'within the second JE waits for');
  assert.deepEqual(page.log, [], 'after it');
  assert.equal(page.early.filter(request => request.path.endsWith('/bootstrap')).length, 1, 'the configuration is there');
  page.showPoster();
  await page.frame();
  assert.deepEqual(page.log, [], 'nor in the frame that shows them');
  await page.booted();
  assert.deepEqual(page.came().sort(), ['bundle.js', 'translations.js'], 'asked for once');
  assert.equal(page.log.at(-1), START);
});

for (const comes of ['before the posters', 'after them', 'after JE has asked for it itself']) test(`on a first visit JE's code comes behind everything of Jellyfin's, and is taken in once: ${comes}`, async t => {
  const page = open(t, { scriptTiming: { transferSize: 26300, encodedBodySize: 26000 } });
  await turns(20);
  page.signIn();
  await turns(20);
  const links = [...page.document.head.querySelectorAll('link[rel="prefetch"]')], came = () => links[0].dispatchEvent(new page.window.Event('load'));
  assert.deepEqual([links.length, page.asked, page.log], [1, [], []]);
  if (comes === 'before the posters') {
    came();
    await turns(5);
    assert.deepEqual([page.asked, page.log], [['core'], []], 'taken in, and nothing of it runs');
  }
  page.showPoster();
  if (comes === 'after them') { await page.frame(); came(); }
  await page.booted();
  if (comes === 'after JE has asked for it itself') { came(); await turns(5); }
  assert.deepEqual(page.requests.map(request => request.url), [links[0].href], 'at the same address');
  assert.equal(page.log.filter(name => name === START).length, 1);
});

test('somebody who goes on to a title while a first visit still fetches JE\'s code: only what the title adds is asked for besides', async t => {
  const page = open(t, { scriptTiming: { transferSize: 26300, encodedBodySize: 26000 } });
  await turns(20);
  page.signIn();
  await turns(20);
  page.window.location.hash = '#/details?id=a';
  page.showPoster('itemName');
  await page.booted();
  assert.deepEqual(page.asked, ['core', 'details']);
  assert.equal(page.requests[0].url, page.document.head.querySelector('link[rel="prefetch"]').href);
});

test('where no poster comes JE waits for a second, and then takes the time the browser has left over', async t => {
  const page = open(t);
  page.signIn();
  await page.booted();
  assert.ok(page.waited() >= 1000 && page.waited() < 2000, `${page.waited()} ms`);
  assert.equal(page.document.querySelector('.card'), null);
});

for (const [label, options] of [
  ['a user who may guard titles', { publicConfig: { SpoilerBlurEnabled: true } }],
  ['a splash screen that stands over the page until JE is there', { publicConfig: { EnableCustomSplashScreen: true } }],
  ['a tab of Home that is not Jellyfin\'s', { address: '#/home?tab=2' }],
  ['a title\'s own page', { address: '#/details?id=a' }],
  ['a library, which may be shown without any poster', { address: '#/movies?topParentId=a' }],
  ['a page without posters', { address: '#/search' }]
]) test(`${label}: JE's code is asked for before Jellyfin has signed in, as ever`, async t => {
  const page = open(t, options);
  await turns(40);
  assert.deepEqual(page.came().sort(), ['bundle.js', 'translations.js']);
  page.signIn();
  await page.booted();
});

test('Home\'s Favorites have posters of Jellyfin\'s own', async t => {
  const page = open(t, { address: '#/home?tab=1' });
  page.signIn();
  await turns(40);
  assert.deepEqual(page.log, []);
  page.showPoster();
  await page.booted();
});

test('another user who comes while JE waits for the posters: JE begins again with theirs, and what was asked for the first is not used', async t => {
  const page = open(t, { userSettings: user => ({ DisplayLanguage: user === 'user-b' ? 'de' : 'fr' }) });
  page.signIn();
  await turns(20);
  page.setUser('user-b');
  page.showPoster();
  await page.booted();
  assert.equal(page.plugin.currentSettings.displayLanguage, 'de');
  assert.equal(page.hostRequests.filter(path => path === '/JellyfinEnhanced/bootstrap').length, 1);
  await until(() => page.log.filter(name => name === START).length === 1);
});
