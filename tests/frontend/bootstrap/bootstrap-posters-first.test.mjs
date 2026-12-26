import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOT_MODULES, bootLoader, until } from '../helpers/loader-harness.mjs';

// Until the first posters are on the screen JE asks for its configuration and for nothing else, and runs nothing of its own: its strings and its
// code come after them (client/src/bootstrap/loader/first-view.ts `posters`). Users with hidden or guarded titles get JE before the posters.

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

test('before the first posters of Home JE asks only for its configuration and runs nothing; its strings and its code come once they are drawn', async t => {
  const page = open(t);
  await turns(20);
  assert.deepEqual(page.came(), [], 'before the sign-in');
  page.signIn();
  await turns(40);
  assert.ok(page.waited() < 900, 'within the second JE waits for');
  assert.deepEqual([page.came(), page.log], [[], []], 'after it');
  assert.equal(page.early.filter(request => request.path.endsWith('/bootstrap')).length, 1, 'the configuration is there');
  page.showPoster();
  await page.frame();
  assert.deepEqual(page.came(), [], 'nor in the frame that shows them');
  await page.booted();
  assert.deepEqual(page.came().sort(), ['bundle.js', 'translations.js']);
  assert.equal(page.log.at(-1), START);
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
  assert.deepEqual(page.came(), []);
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
