// The page on which somebody signs in follows the administrator too (client/src/bootstrap/loader/sign-in-page.ts,
// docs/rewrite/live.md): nobody is signed in, so nothing tells it, and it looks itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bootLoader, BOOT_MODULES, until } from '../helpers/loader-harness.mjs';
import { bootstrapFixture, USER_A } from '../contracts/fixtures.mjs';

const wait = ms => new Promise(resolve => { setTimeout(resolve, ms); });
const LOOK = 60_000;

/** `server.config` is the public configuration; `asked` how often the page looked at it since it was opened. */
function open(t, config = {}, options = {}) {
  const server = { config, asked: 0, down: false };
  const page = bootLoader(t, { manifest: [...BOOT_MODULES], stored: { AccessToken: null }, ...options, ajax(path) {
    if (path.endsWith('/public-config')) {
      server.asked++;
      if (server.down) throw new Error('503');
      return { ...server.config };
    }
    if (path.endsWith('/bootstrap')) return bootstrapFixture({ UserId: USER_A, PublicConfig: { ...server.config }, UserSettings: { Settings: { IsAdmin: false } }, ComponentScripts: BOOT_MODULES, ComponentGroups: [] });
    if (path.endsWith('/live')) return bootstrapFixture({}).Live.Stamp;
    if (path.endsWith('.json')) return {};
    throw new Error(`Unexpected endpoint ${path}`);
  } });
  const image = { started: 0, stopped: 0 };
  Object.assign(page.plugin, { initializeLoginImage() { image.started++; }, stopLoginImage() { image.stopped++; } });
  return Object.assign(page, { server, image,
    banner: () => page.document.getElementById('je-maintenance-banner'),
    imageScripts: () => page.scripts.filter(script => script.src.includes('/extras/login-image.js')).length,
    see(state) { Object.defineProperty(page.document, 'visibilityState', { configurable: true, value: state }); page.document.dispatchEvent(new page.window.Event('visibilitychange')); } });
}
const MAINTENANCE = { MaintenanceModeEnabled: true, MaintenanceModeMessage: 'Back at nine' };

test('maintenance that begins, changes and ends is on the open login page within a minute, and a closed notice stays closed', async t => {
  const page = open(t);
  await until(() => page.server.asked === 1);
  await wait(10);
  assert.equal(page.banner(), null);
  page.server.config = { ...MAINTENANCE };
  await wait(LOOK);
  assert.match(page.banner().textContent, /Back at nine/);
  page.server.config.MaintenanceModeMessage = 'Back at ten';
  await wait(LOOK);
  assert.match(page.banner().textContent, /Back at ten/);
  page.banner().querySelector('button').click();
  await wait(2 * LOOK);
  assert.equal(page.banner(), null, 'the same notice does not come back');
  page.server.config.MaintenanceModeMessage = 'Back at noon';
  await wait(LOOK);
  assert.match(page.banner().textContent, /Back at noon/);
  page.server.config = {};
  await wait(LOOK);
  assert.equal(page.banner(), null);
  assert.equal(page.document.getElementById('je-maintenance-banner-style'), null);
});

test('the login image comes with its setting, its script once, and goes again', async t => {
  const page = open(t, { EnableLoginImage: false });
  await until(() => page.server.asked === 1);
  page.server.config = { EnableLoginImage: true };
  await wait(LOOK);
  assert.equal(page.imageScripts(), 1);
  page.server.config = { EnableLoginImage: false };
  await wait(LOOK);
  assert.deepEqual(page.image, { started: 0, stopped: 1 });
  page.server.config = { EnableLoginImage: true };
  await wait(2 * LOOK);
  assert.deepEqual([page.image, page.imageScripts()], [{ started: 1, stopped: 1 }, 1]);
});

test('a login page nobody sees asks nothing; seen again it looks at once, but no more than each ten seconds; a server that is down is asked again', async t => {
  const page = open(t);
  await until(() => page.server.asked === 1);
  page.see('hidden');
  await wait(5 * LOOK);
  assert.equal(page.server.asked, 1);
  page.server.down = true;
  page.see('visible');
  await wait(10);
  assert.equal(page.server.asked, 2);
  page.server.down = false;
  page.server.config = { ...MAINTENANCE };
  page.see('hidden');
  page.see('visible');
  page.document.dispatchEvent(new page.window.Event('viewshow'));
  await wait(10);
  assert.equal(page.server.asked, 2);
  await wait(LOOK);
  assert.ok(page.banner());
});

test('signed in, the page does not look: its own configuration is what counts; signed out in the same page, it looks again', async t => {
  const page = open(t, { ...MAINTENANCE });
  await until(() => page.banner());
  page.server.config = {};
  page.signIn({ user: 'user-a', token: 'test-token' });
  await page.booted();
  assert.equal(page.banner(), null, 'over by the time somebody signed in');
  const { asked } = page.server;
  await wait(3 * LOOK);
  assert.equal(page.server.asked, asked);
  page.switchUser(null);
  page.server.config = { ...MAINTENANCE };
  page.document.dispatchEvent(new page.window.Event('viewshow'));
  await wait(100);
  assert.ok(page.banner());
  // Nobody has looked since it ended.
  page.server.config = {};
  page.switchUser('user-a');
  await until(() => !page.banner());
});
