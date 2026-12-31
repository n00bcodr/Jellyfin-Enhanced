import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, jsonResponse, plain, deferred } from '../helpers/harness.mjs';
import { bootstrapFixture, contractValue } from '../contracts/fixtures.mjs';
import { readBookmarks, readExtras, storedBookmarks } from '../fixtures/bookmark-document.mjs';

const modules = ['core/navigation.js', 'core/session.js', 'enhanced/config.js'];
const payload = (extra = {}) => bootstrapFixture({ ComponentScripts: modules, ...extra });
async function until(predicate) {
  const deadline = performance.now() + 3000;
  while (performance.now() < deadline) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 1));
  }
  assert.ok(predicate(), 'bootstrap did not reach expected state');
}
// Script transport is simulated; plugin.js, config.js and session.js execute unchanged.
// Optional feature callbacks are spies to verify the bootstrap dispatch contract.
function setup(t, { data = payload(), ajax, bundle = 'ok', dev = false, storage = {}, admin = () => false, locale, expectedConsoleErrors = [] } = {}) {
  let userId = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  let serverId = 'server-a';
  const calls = [], scripts = [], initialized = [], logged = [];
  let translationLoads = 0;
  const h = createHarness({ expectedConsoleErrors, fetch: async address => {
    if (locale) return jsonResponse(locale);
    if (/\/bundle\.js$|\/js\/.*\.js$/.test(new URL(address).pathname)) return new Response(''); // Brought into the browser's cache; the script tag below runs it.
    throw new Error(`Unexpected network request: ${address}`);
  }, html: `<script plugin="Jellyfin Enhanced" version="1.2.3-build123"${dev ? ' dev="true"' : ''}></script>`,
    apiClient: { serverId: () => serverId, getCurrentUserId: () => userId, getCurrentUser: async () => ({ Id: userId, Policy: { IsAdministrator: admin(userId) } }), ajax: async request => {
      const path = new URL(request.url).pathname; calls.push(path);
      if (ajax) return ajax(path, request);
      if (path.endsWith('/bootstrap')) return typeof data === 'function' ? data(userId) : data;
      throw new Error(`Unexpected endpoint ${path}`);
    } } });
  t.after(() => h.close());
  for (const [key, value] of Object.entries(storage)) h.window.localStorage.setItem(key, value);
  h.window.requestIdleCallback = callback => { queueMicrotask(() => callback({ didTimeout: false, timeRemaining: () => 100 })); return 1; };
  const append = h.document.head.appendChild.bind(h.document.head);
  const executeModule = name => {
    h.load(name);
    if (name === 'enhanced/config.js') {
      for (const name of ['QualityTags', 'HiddenContent', 'CalendarPage', 'JellyseerrScript', 'ReviewsScript'])
        h.window.JellyfinEnhanced[`initialize${name}`] = () => initialized.push(name);
      h.window.JellyfinEnhanced.hideSplashScreen = () => initialized.push('hideSplash');
    }
  };
  h.document.head.appendChild = node => {
    const result = append(node);
    if (node.tagName !== 'SCRIPT') return result;
    scripts.push(node);
    queueMicrotask(() => {
      const path = new URL(node.src).pathname;
      if (path.endsWith('/translations.js') && locale) h.load('enhanced/translations.js');
      else if (path.endsWith('/translations.js')) h.window.JellyfinEnhanced.loadTranslations = async () => { translationLoads++; return { greeting: 'Hello' }; };
      else if (path.endsWith('/contracts/bootstrap.js')) h.load('contracts/bootstrap.js');
      else if (path.endsWith('/bundle.js')) {
        if (bundle === 'error') { node.onerror(); return; }
        if (bundle === 'ok') {
          h.window.__JE_BUNDLE_TOTAL = modules.length;
          h.window.__JE_BUNDLE_MODULES = modules.map(name => () => executeModule(name));
        }
      } else {
        const name = path.split('/js/')[1];
        if (modules.includes(name)) executeModule(name);
        else if (name === 'others/splashscreen.js') h.window.JellyfinEnhanced.initializeSplashScreen ??= () => {}; // The loader looks for what it leaves behind.
      }
      node.onload?.();
    });
    return result;
  };
  h.window.console.log = (...line) => logged.push(line.join(' '));
  h.load('plugin.js');
  return { ...h, calls, scripts, initialized, logged, get translationLoads() { return translationLoads; }, get plugin() { return h.window.JellyfinEnhanced; },
    switchServer(id) { serverId = id; h.window.JellyfinEnhanced.session?.checkNow('test'); },
    switchUser(id) { userId = id; h.window.JellyfinEnhanced.session.checkNow('test'); } };
}

test('bootstrap shares one request and loads actual settings before enabled feature initialization', async t => {
  const h = setup(t, { data: payload({ PublicConfig: { QualityTagsEnabled: true, HiddenContentEnabled: true, CalendarPageEnabled: true,
    JellyseerrEnabled: true, JellyseerrShowSearchResults: false, ShowReviews: true }, UserSettings: { Settings: { QualityTagsEnabled: false } } }) });
  await until(() => h.plugin.initialized);
  assert.deepEqual(h.calls, ['/JellyfinEnhanced/bootstrap']);
  assert.equal(h.plugin.pluginVersion, '1.2.3');
  assert.equal(h.plugin.currentSettings.qualityTagsEnabled, false);
  assert.deepEqual(h.initialized, ['ReviewsScript', 'HiddenContent', 'CalendarPage', 'hideSplash']);
  assert.equal(h.window.__JE_BUNDLE_PROGRESS, 3);
  assert.equal(h.window.__JE_BUNDLE_MODULES, undefined);
  assert.ok(h.scripts.every(s => s.src.includes('v=1.2.3-build123')));
});

for (const bundle of ['error', 'malformed']) test(`bundle ${bundle} falls back to ordered real modules`, async t => {
  const h = setup(t, { bundle, data: payload({ ComponentScripts: [' // comment', 'core/navigation.js', ' core/session.js ', '', 'enhanced/config.js'] }) });
  await until(() => h.plugin.initialized);
  const components = h.scripts.filter(s => modules.some(name => s.src.includes(name)));
  assert.equal(components.length, 3);
  assert.ok(components[0].src.includes('core/navigation.js'));
  assert.ok(components.every(s => s.async === false));
  assert.equal(h.plugin.session.getUserId(), 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
});

test('the escaper of the loader escapes every value, not only strings, before the UI kit has loaded', t => {
  const h = setup(t, {});
  assert.equal(h.plugin.escapeHtml(['<img src=x>']), '&lt;img src=x&gt;');
  assert.equal(h.plugin.escapeHtml({ toString: () => '"&\'' }), '&quot;&amp;&#039;');
  assert.equal(h.plugin.escapeHtml(null), '');
});

test('development mode bypasses bundle and executes manifest modules', async t => {
  const h = setup(t, { dev: true }); await until(() => h.plugin.initialized);
  assert.equal(h.scripts.some(s => s.src.includes('/bundle.js')), false);
  assert.ok(h.plugin.loadSettings);
});

test('wrong-user bootstrap is rejected and endpoint failures retain safe defaults', async t => {
  const h = setup(t, { expectedConsoleErrors: ['Failed to fetch version'], ajax: async path => {
    if (path.endsWith('/bootstrap')) return payload({ UserId: 'other-user', PrivateConfig: { SonarrUrl: 'secret' }, UserSettings: { Settings: { QualityTagsEnabled: true } } });
    if (path.endsWith('/public-config')) return {};
    if (path.endsWith('/component-scripts.json')) return modules;
    if (path === '/Plugins') return [];
    throw new Error('offline');
  } });
  await until(() => h.plugin.initialized);
  assert.equal(h.plugin.pluginConfig.SonarrUrl, undefined);
  assert.equal(h.plugin.currentSettings.qualityTagsEnabled, false);
  assert.equal(h.plugin.pluginVersion, 'unknown');
  assert.deepEqual(plain(h.plugin.userConfig.bookmark), { bookmarks: {} });
  assert.equal(h.calls.filter(p => p.includes('/user-settings/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/')).length, 5);
});

for (const installed of [true, false]) test(`delivery plugin flags reflect installed=${installed}`, async t => {
  const h = setup(t, { data: payload({ HasCustomTabs: installed, HasPluginPages: installed,
    PublicConfig: { BookmarksUseCustomTabs: true, CalendarUsePluginPages: true } }) });
  await until(() => h.plugin.initialized);
  assert.equal(h.plugin.pluginConfig.BookmarksUseCustomTabs, installed);
  assert.equal(h.plugin.pluginConfig.CalendarUsePluginPages, installed);
});

test('identity transition immediately removes private admin data and replaces user documents', async t => {
  const h = setup(t, { admin: id => id === 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', data: id => payload({ UserId: id, PrivateConfig: id === 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' ? { SonarrUrl: 'secret' } : null,
    UserSettings: { Settings: { IsAdmin: id === 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', QualityTagsEnabled: id === 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' }, Bookmark: null, BookmarkSnapshot: { Revision: 'snapshot:1', Document: JSON.stringify({ Bookmarks: { [id]: contractValue('BookmarkItem', { Name: id }) } }) } } }) });
  await until(() => h.plugin.initialized);
  assert.equal(h.plugin.pluginConfig.SonarrUrl, 'secret');
  const loaded = new Promise(resolve => h.document.addEventListener('je:user-data-loaded', resolve, { once: true }));
  h.switchUser('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
  assert.equal(h.plugin.pluginConfig.SonarrUrl, undefined);
  assert.deepEqual(plain(h.plugin.currentSettings), {});
  assert.deepEqual(plain(h.plugin.userConfig.bookmark), { bookmarks: {} });
  await loaded;
  assert.equal(h.plugin.currentSettings.qualityTagsEnabled, true);
  assert.deepEqual(plain(h.plugin.userConfig.bookmark.bookmarks), { 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb': Object.fromEntries(Object.entries(contractValue('BookmarkItem', { Name: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' })).map(([key, value]) => [key.charAt(0).toLowerCase() + key.slice(1), value])) });
  assert.ok(h.initialized.includes('QualityTags'));
});

for (const saved of [null, 'fr']) test(`default display language respects existing preference ${saved}`, async t => {
  const h = setup(t, { data: payload({ PublicConfig: { DefaultLanguage: 'pt-br' } }), storage: saved ? { 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-language': saved } : {} });
  await until(() => h.plugin.initialized);
  assert.equal(h.window.localStorage.getItem('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-language'), saved || 'pt-BR');
});

test('translation cache clear removes stale locales but preserves newer entries and unrelated storage', async t => {
  const h = setup(t, { data: payload({ PublicConfig: { ClearTranslationCacheTimestamp: 2000 } }), storage: {
    JE_translation_en: 'old', JE_translation_ts_en: '1000', JE_translation_fr: 'new', JE_translation_ts_fr: '3000', unrelated: 'keep'
  } });
  await until(() => h.plugin.initialized);
  assert.equal(h.window.localStorage.getItem('JE_translation_en'), null);
  assert.equal(h.window.localStorage.getItem('JE_translation_ts_en'), null);
  assert.equal(h.window.localStorage.getItem('JE_translation_fr'), 'new');
  assert.equal(h.window.localStorage.getItem('JE_translation_ts_fr'), '3000');
  assert.equal(h.window.localStorage.getItem('unrelated'), 'keep');
  assert.equal(h.window.localStorage.getItem('JE_translations_cleared_ts'), '2000');
  assert.equal(h.translationLoads, 2);
});

test("a server's translation cache clear is handled once, not again on the next page load", async t => {
  const cleared = Date.now() - 60_000;
  // The real loader and the real translations module; `locale` is every locale file.
  const load = async storage => {
    const h = setup(t, { data: payload({ PublicConfig: { ClearTranslationCacheTimestamp: cleared } }), locale: { greeting: 'Hello' }, storage });
    await until(() => h.plugin.initialized);
    return { clears: h.logged.filter(line => line.includes('Server-triggered translation cache clear')).length, storage: { ...h.window.localStorage } };
  };
  const first = await load({ 'JE_translation_en_1.2.3': '{"greeting":"Old"}', 'JE_translation_ts_en_1.2.3': String(cleared - 1000) });
  assert.equal(first.clears, 1);
  assert.equal(first.storage['JE_translation_en_1.2.3'], '{"greeting":"Hello"}', 'the entry from before the clear was replaced');
  const second = await load(first.storage);
  assert.equal(second.clears, 0);
  assert.deepEqual(second.storage, first.storage, 'nothing is removed or fetched again');
});

test('translation cache already newer than invalidation avoids redundant reload', async t => {
  const h = setup(t, { data: payload({ PublicConfig: { ClearTranslationCacheTimestamp: 2000 } }), storage: {
    JE_translation_en: 'new', JE_translation_ts_en: '3000'
  } });
  await until(() => h.plugin.initialized);
  assert.equal(h.translationLoads, 1);
  assert.equal(h.window.localStorage.getItem('JE_translation_en'), 'new');
});

/** Browsers that cannot keep anything: the store has no room left, or is not allowed, and then the word `localStorage` throws already. */
const storeless = {
  'whose store is full': window => { window.Storage.prototype.setItem = () => { throw new window.DOMException('full', 'QuotaExceededError'); }; },
  'whose store is switched off': window => {
    for (const store of ['localStorage', 'sessionStorage']) Object.defineProperty(window, store, { get() { throw new window.DOMException('denied', 'SecurityError'); } });
  }
};
for (const [browser, limit] of Object.entries(storeless)) test(`a browser ${browser} starts JE after the server had its translations read anew`, async t => {
  const h = setup(t, { data: payload({ PublicConfig: { ClearTranslationCacheTimestamp: 2000 } }), storage: { JE_translation_en: 'old', JE_translation_ts_en: '1000' } });
  limit(h.window);
  await until(() => h.plugin.initialized);
  assert.equal(h.calls.filter(path => path !== '/JellyfinEnhanced/bootstrap').length, 0, 'the one answer was used');
  // The words of before the clear are not shown, also where nothing can be noted down.
  assert.equal(h.translationLoads, browser === 'whose store is full' ? 2 : 1);
});

for (const expired of [false, true]) test(`maintenance banner treats message as text and suppresses expired=${expired}`, async t => {
  const h = setup(t, { data: payload({ PublicConfig: { MaintenanceModeEnabled: true,
    MaintenanceModeMessage: '<img src=x onerror=alert(1)>', MaintenanceModeEndsAt: expired ? '2000-01-01T00:00:00Z' : null,
    EnableLoginImage: true } }) });
  await until(() => h.plugin.initialized);
  const banner = h.document.querySelector('#je-maintenance-banner');
  if (expired) assert.equal(banner, null);
  else { assert.ok(banner.textContent.includes('<img')); assert.equal(banner.querySelector('img'), null); }
  assert.equal(h.scripts.filter(s => s.src.includes('/extras/login-image.js')).length, 1);
});

test('after a switch, a bootstrap answered for another user is replaced by the new user\'s own data', async t => {
  // A misrouted or cached bootstrap still names the previous user: reload per endpoint instead.
  let current = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const h = setup(t, { admin: id => id === 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', ajax: async path => {
    if (path.endsWith('/bootstrap')) return payload({ UserId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', PrivateConfig: { SonarrUrl: 'secret' }, UserSettings: { Bookmark: { Bookmarks: { [current === 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' ? 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' : 'stolen']: {} } } } });
    if (path === '/JellyfinEnhanced/user-settings/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/bookmark-document') return { Revision: 'fallback:1', Document: JSON.stringify({ Bookmarks: { 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb': { Name: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' } } }) };
    if (path.startsWith('/JellyfinEnhanced/user-settings/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/') || path.endsWith('/private-config')) return {};
    throw new Error(`Unexpected endpoint ${path}`);
  } });
  await until(() => h.plugin.initialized);
  assert.equal(h.plugin.pluginConfig.SonarrUrl, 'secret');
  const loaded = new Promise(resolve => h.document.addEventListener('je:user-data-loaded', resolve, { once: true }));
  current = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'; h.switchUser('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
  await loaded;
  assert.equal(h.plugin.pluginConfig.SonarrUrl, undefined);
  assert.deepEqual(plain(h.plugin.userConfig.bookmark.bookmarks), { 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb': { name: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' } });
  assert.ok(h.calls.includes('/JellyfinEnhanced/user-settings/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/bookmark-document'));
});

test('late bootstrap for previous identity cannot restore private config or bookmarks', async t => {
  const stale = deferred();
  let bStarted = false;
  const h = setup(t, { data: id => {
    if (id === 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb') { bStarted = true; return stale.promise; }
    return payload({ UserId: id, UserSettings: { Bookmark: null, BookmarkSnapshot: { Revision: 'snapshot:1', Document: JSON.stringify({ Bookmarks: { [id]: contractValue('BookmarkItem', { Name: id }) } }) } } });
  } });
  await until(() => h.plugin.initialized);
  h.switchUser('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
  await until(() => bStarted);
  const loaded = new Promise(resolve => h.document.addEventListener('je:user-data-loaded', resolve, { once: true }));
  h.switchUser('cccccccccccccccccccccccccccccccc');
  await loaded;
  stale.resolve(payload({ UserId: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', PrivateConfig: { SonarrUrl: 'secret' }, UserSettings: { Bookmark: { Bookmarks: { stolen: {} } } } }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.plugin.pluginConfig.SonarrUrl, undefined);
  assert.deepEqual(plain(h.plugin.userConfig.bookmark.bookmarks), { 'cccccccccccccccccccccccccccccccc': Object.fromEntries(Object.entries(contractValue('BookmarkItem', { Name: 'cccccccccccccccccccccccccccccccc' })).map(([key, value]) => [key.charAt(0).toLowerCase() + key.slice(1), value])) });
});

// The per-endpoint fallback (a bootstrap naming another user) has its own late-response guards.
for (const late of ['private-config', 'settings']) test(`per-endpoint fallback drops a late ${late} response from the previous identity`, async t => {
  const stale = deferred();
  let bWaiting = false;
  const h = setup(t, { ajax: async path => {
    if (path.endsWith('/bootstrap')) return payload({ UserId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' });
    if (path.endsWith('/private-config')) {
      if (late === 'private-config' && h.plugin.session.getUserId() === 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb') { bWaiting = true; return stale.promise; }
      return {};
    }
    if (path === '/JellyfinEnhanced/user-settings/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/bookmark-document' && late === 'settings') { bWaiting = true; return stale.promise; }
    if (path === '/JellyfinEnhanced/user-settings/cccccccccccccccccccccccccccccccc/bookmark-document') return { Revision: 'fallback:1', Document: JSON.stringify({ Bookmarks: { 'cccccccccccccccccccccccccccccccc': { Name: 'cccccccccccccccccccccccccccccccc' } } }) };
    if (/^\/JellyfinEnhanced\/user-settings\/[bc]{32}\//.test(path)) return {};
    throw new Error(`Unexpected endpoint ${path}`);
  } });
  await until(() => h.plugin.initialized);
  h.switchUser('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
  await until(() => bWaiting);
  const loaded = new Promise(resolve => h.document.addEventListener('je:user-data-loaded', resolve, { once: true }));
  h.switchUser('cccccccccccccccccccccccccccccccc');
  await loaded;
  stale.resolve(late === 'private-config' ? { SonarrUrl: 'secret' } : { Revision: 'stale:1', Document: JSON.stringify({ Bookmarks: { stolen: {} } }) });
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.plugin.pluginConfig.SonarrUrl, undefined);
  assert.deepEqual(plain(h.plugin.userConfig.bookmark.bookmarks), { 'cccccccccccccccccccccccccccccccc': { name: 'cccccccccccccccccccccccccccccccc' } });
});

// Item looks are projected per caller (only items that user can see); a same-tab switch must not keep the last user's list.
const LOOK_A = [contractValue('TagLookItemOverride', { ItemId: 'a'.repeat(32), Layout: 'bands' })], LOOK_B = [contractValue('TagLookItemOverride', { ItemId: 'b'.repeat(32), Layout: 'minimal' })];
test('a same-tab user switch serves the incoming user\'s item looks from the bootstrap', async t => {
  const h = setup(t, { data: id => payload({ UserId: id, PublicConfig: { TagLookItemOverrides: id === 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' ? LOOK_A : LOOK_B } }) });
  await until(() => h.plugin.initialized);
  assert.deepEqual(plain(h.plugin.pluginConfig.TagLookItemOverrides), LOOK_A);
  const loaded = new Promise(resolve => h.document.addEventListener('je:user-data-loaded', resolve, { once: true }));
  h.switchUser('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
  assert.equal(h.plugin.pluginConfig.TagLookItemOverrides, null, 'nothing reads the outgoing list during the switch');
  await loaded;
  assert.deepEqual(plain(h.plugin.pluginConfig.TagLookItemOverrides), LOOK_B);
  assert.equal(h.calls.filter(p => p.endsWith('/bootstrap')).length, 2);
});

test('a same-tab user switch on the per-endpoint fallback refetches the public config for the item looks and Seerr\'s address', async t => {
  let id = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const h = setup(t, { ajax: async path => {
    if (path.endsWith('/bootstrap')) return payload({ UserId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', PublicConfig: { TagLookItemOverrides: LOOK_A, JellyseerrBaseUrl: 'http://seerr.invalid' } });
    if (path.endsWith('/public-config')) return { TagLookItemOverrides: id === 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' ? LOOK_B : LOOK_A, JellyseerrBaseUrl: '', JellyseerrUrlMappings: '', QualityTagsEnabled: true };
    if (path.endsWith('/private-config') || path.startsWith('/JellyfinEnhanced/user-settings/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/')) return {};
    throw new Error(`Unexpected endpoint ${path}`);
  } });
  await until(() => h.plugin.initialized);
  assert.deepEqual(plain(h.plugin.pluginConfig.TagLookItemOverrides), LOOK_A);
  assert.ok(!h.calls.includes('/JellyfinEnhanced/public-config'), 'the boot used the bootstrap');
  const loaded = new Promise(resolve => h.document.addEventListener('je:user-data-loaded', resolve, { once: true }));
  id = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'; h.switchUser('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
  await loaded;
  assert.deepEqual(plain(h.plugin.pluginConfig.TagLookItemOverrides), LOOK_B);
  assert.equal(h.plugin.pluginConfig.JellyseerrBaseUrl, '', 'who is shut out of Seerr does not keep the address of the user before');
  assert.equal(h.plugin.pluginConfig.QualityTagsEnabled, false, 'only the per-user fields are taken from it');
  assert.ok(h.calls.includes('/JellyfinEnhanced/public-config'));
});

for (const [name, mutate] of [
  ['missing user identity', p => { delete p.UserId; }],
  ['malformed public field', p => { p.PublicConfig.QualityTagsEnabled = 'true'; }],
  ['private data for a non-admin', p => { p.PrivateConfig = contractValue('BootstrapPrivateConfig', { SonarrUrl: 'do-not-apply' }); }],
  ['forged administrator status', p => { p.UserSettings.Settings = contractValue('BootstrapSettings', { IsAdmin: true }); }],
  ['partial document', p => { p.UserSettings.Bookmark = { Bookmarks: { stolen: {} } }; }],
]) test(`real loader rejects ${name} and uses endpoint fallback`, async t => {
  const invalid = payload({ PublicConfig: { QualityTagsEnabled: true } });
  mutate(invalid);
  const h = setup(t, { ajax: async path => {
    if (path.endsWith('/bootstrap')) return invalid;
    if (path.endsWith('/component-scripts.json')) return modules;
    if (path === '/Plugins') return [];
    if (path.endsWith('/version')) return { Version: 'fallback' };
    return {};
  } });
  await until(() => h.plugin.initialized);
  assert.ok(h.calls.some(path => path.includes('/user-settings/')));
  assert.equal(h.plugin.pluginConfig.SonarrUrl, undefined);
  assert.equal(h.plugin.currentSettings.qualityTagsEnabled, false);
  assert.equal(h.plugin.userConfig.settings.isAdmin, undefined);
  assert.deepEqual(plain(h.plugin.userConfig.bookmark), { bookmarks: {} });
  assert.equal(h.plugin.userConfig.bookmarkRevision, null);
});

test('real loader preserves null document failures without throwing or inventing a payload', async t => {
  const h = setup(t, { data: payload({ UserSettings: { Settings: null, Shortcuts: null, Bookmark: null, Elsewhere: null, HiddenContent: null } }) });
  await until(() => h.plugin.initialized);
  assert.deepEqual(h.calls, ['/JellyfinEnhanced/bootstrap']);
  assert.deepEqual(plain(h.plugin.userConfig.bookmark.bookmarks), {});
  assert.equal(h.plugin.currentSettings.qualityTagsEnabled, false);
});

// Both are saved whole: an empty stand-in would let the next edit replace the stored list with one entry.
test('real loader keeps a hidden list or shortcut list the bootstrap could not load unknown instead of empty', async t => {
  const h = setup(t, { data: payload({ UserSettings: { Shortcuts: null, HiddenContent: null } }) });
  await until(() => h.plugin.initialized);
  assert.equal(h.plugin.userConfig.hiddenContent, null);
  assert.equal(h.plugin.userConfig.shortcuts, null);
});

test('real loader keeps a hidden list or shortcut list whose fallback request failed unknown instead of empty', async t => {
  const invalid = payload();
  invalid.UserSettings.Bookmark = { Bookmarks: { stolen: {} } };
  const h = setup(t, { ajax: async path => {
    if (path.endsWith('/bootstrap')) return invalid;
    if (path.endsWith('/component-scripts.json')) return modules;
    if (path === '/Plugins') return [];
    if (path.endsWith('/version')) return { Version: 'fallback' };
    if (path.endsWith('/hidden-content.json') || path.endsWith('/shortcuts.json')) throw Object.assign(new Error('Gateway Timeout'), { status: 504 });
    return {};
  } });
  await until(() => h.plugin.initialized);
  assert.ok(h.calls.some(path => path.endsWith('/hidden-content.json')));
  assert.equal(h.plugin.userConfig.hiddenContent, null);
  assert.equal(h.plugin.userConfig.shortcuts, null);
});

// Upstream's bootstrap leaves a document that failed to load out of UserSettings (Jellyfin's serializer omits nulls),
// and its client reads a missing one as not loaded. This tree's bootstrap writes the null, and a bootstrap without the
// document fails the contract: the loader then reads each document on its own and never takes one as empty.
test('real loader reads a hidden list or shortcut list left out of the bootstrap on its own, never as empty', async t => {
  const missing = payload();
  delete missing.UserSettings.HiddenContent;
  delete missing.UserSettings.Shortcuts;
  const h = setup(t, { ajax: async path => {
    if (path.endsWith('/bootstrap')) return missing;
    if (path.endsWith('/component-scripts.json')) return modules;
    if (path === '/Plugins') return [];
    if (path.endsWith('/version')) return { Version: 'fallback' };
    if (path.endsWith('/hidden-content.json')) return { Items: { a: { ItemId: 'a' } }, Settings: {} };
    if (path.endsWith('/shortcuts.json')) return { Shortcuts: [{ Name: 'GoToHome', Key: 'Q' }] };
    return {};
  } });
  await until(() => h.plugin.initialized);
  assert.deepEqual(plain(h.plugin.userConfig.hiddenContent), { items: { a: { itemId: 'a' } }, settings: {} });
  assert.deepEqual(plain(h.plugin.userConfig.shortcuts), { Shortcuts: [{ Name: 'GoToHome', Key: 'Q' }] });
});

// hidden-content.json as the server stores and answers it: the C# model's property names with every
// property present. A POST is bound to that model (names matched case-insensitively, absent ones at
// their defaults) and written back out with the model's names. Upstream's test (7649dda9), except that this tab
// unhides `a`, not the Continue Watching entry: here an unhide removes every entry stored for one item ID.
const HIDDEN_SETTINGS = { Enabled: true, FilterLibrary: true, FilterDiscovery: true, FilterUpcoming: true, FilterCalendar: true, FilterSearch: false,
  FilterRecommendations: true, FilterRequests: true, FilterNextUp: true, FilterContinueWatching: true, ShowHideButtons: true,
  ShowHideConfirmation: true, ShowButtonJellyseerr: true, ShowButtonLibrary: false, ShowButtonDetails: true, ShowButtonCast: false,
  ExperimentalHideCollections: false };
const HIDDEN_ITEM = { ItemId: '', Name: '', Type: '', TmdbId: '', HiddenAt: '', PosterPath: '', SeriesId: '', SeriesName: '',
  SeasonNumber: null, EpisodeNumber: null, HideScope: 'global' };
const bindTo = (model, body) => Object.fromEntries(Object.entries(model).map(([name, value]) => {
  const posted = Object.keys(body || {}).find(key => key.toLowerCase() === name.toLowerCase());
  return [name, posted === undefined ? value : body[posted]];
}));
const asStoredHiddenContent = body => ({
  Items: Object.fromEntries(Object.entries(body.Items ?? body.items ?? {}).map(([key, entry]) => [key, bindTo(HIDDEN_ITEM, entry)])),
  Settings: bindTo(HIDDEN_SETTINGS, body.Settings ?? body.settings)
});

test('a hidden list booted and saved in the shape the server answers and stores keeps every change', async t => {
  const dashed = '01234567-89ab-cdef-0123-456789abcdef', undashed = '0123456789abcdef0123456789abcdef';
  let stored = asStoredHiddenContent({ items: { a: { itemId: 'a', name: 'A' },
    [dashed]: { itemId: dashed, name: 'Episode', type: 'Episode', hideScope: 'continuewatching' },
    [undashed]: { itemId: undashed, name: 'Episode', type: 'Episode' } }, settings: { filterSearch: true } });
  const requests = [];
  const h = setup(t, { ajax: async (path, request) => {
    if (path.endsWith('/bootstrap')) return payload({ PublicConfig: { HiddenContentEnabled: true }, UserSettings: { HiddenContent: plain(stored) } });
    if (path !== '/JellyfinEnhanced/user-settings/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/hidden-content.json') throw new Error(`Unexpected endpoint ${path}`);
    requests.push({ type: request.type, body: request.data && JSON.parse(request.data) });
    if (request.type === 'GET') return plain(stored);
    stored = asStoredHiddenContent(JSON.parse(request.data));
    return { success: true, file: 'hidden-content.json' };
  } });
  await until(() => h.plugin.initialized);
  for (const name of ['data', 'save', 'dialogs', 'filter']) h.load(`enhanced/hiddencontent/hidden-content-${name}.js`);
  const hc = h.plugin.internals.hiddenContent;
  hc.resetFromUserConfig();
  const posts = () => requests.filter(r => r.type === 'POST');

  // Another device hides b and turns the calendar filter off; this tab unhides a, turns the library filter off and
  // hides c.
  stored.Items.b = asStoredHiddenContent({ items: { b: { itemId: 'b', name: 'B' } } }).Items.b;
  stored.Settings.FilterCalendar = false;
  hc.unhideItem('a');
  hc.updateSettings({ filterLibrary: false });
  hc.hideItem({ itemId: 'c', name: 'C', type: 'Movie' });
  await until(() => posts().length === 1);

  assert.deepEqual(Object.keys(stored.Items).sort(), [dashed, undashed, 'b', 'c']);
  assert.equal(stored.Items[undashed].Name, 'Episode');
  assert.equal(stored.Items[dashed].HideScope, 'continuewatching');
  assert.deepEqual(stored.Settings, { ...HIDDEN_SETTINGS, FilterSearch: true, FilterCalendar: false, FilterLibrary: false });
  assert.deepEqual(Object.keys(posts()[0].body).sort(), ['items', 'settings'], 'one spelling of each property is posted');
  assert.equal(hc.isHidden('b'), true, 'the tab shows what the save read');

  hc.unhideItem('b');
  await until(() => posts().length === 2);
  assert.deepEqual(Object.keys(stored.Items).sort(), [dashed, undashed, 'c']);
  await new Promise(resolve => setTimeout(resolve, 1000));
  assert.equal(requests.length, 4, 'two saves, one read and one write each; the stored shape is not taken as a change');
});


test('real loader discards a same-user response after server identity changes during boot', async t => {
  const stale = deferred();
  let requests = 0;
  const h = setup(t, { data: () => ++requests === 1 ? stale.promise : payload() });
  await until(() => requests === 1);
  h.switchServer('server-b');
  stale.resolve(payload({ PublicConfig: { MaintenanceModeMessage: 'stale-server', QualityTagsEnabled: true } }));
  await until(() => h.plugin.initialized);
  assert.ok(requests >= 2);
  assert.equal(h.plugin.currentSettings.qualityTagsEnabled, false);
  assert.notEqual(h.plugin.pluginConfig.MaintenanceModeMessage, 'stale-server');
  assert.ok(!h.calls.some(path => path.includes('/user-settings/')), 'stale identity retries bootstrap instead of applying fallback for the old user');
});

test('fallback settings loader carries the validated content and matching revision into actual saves', async t => {
  const snapshot = contractValue('RevisionedSettingsResponse', { Revision: 'fallback-r1', Settings: { IsAdmin: false, AutoPauseEnabled: false } });
  const writes = [];
  const h = setup(t, { ajax: async (path, request) => {
    if (path.endsWith('/bootstrap')) throw new Error('bootstrap unavailable');
    if (path.endsWith('/public-config')) return {};
    if (path.endsWith('/version')) return '1.2.3';
    if (path.endsWith('/component-scripts.json')) return modules;
    if (path.endsWith('/settings-document')) {
      if (request.type === 'GET') return snapshot;
      writes.push(JSON.parse(request.data)); return { Revision: 'fallback-r2' };
    }
    return {};
  } });
  await until(() => h.plugin.initialized);
  assert.equal(h.plugin.userConfig.settingsRevision, 'fallback-r1');
  assert.equal(h.plugin.currentSettings.autoPauseEnabled, false);
  h.plugin.currentSettings.autoPauseEnabled = true;
  await h.plugin.saveUserSettings('settings.json', h.plugin.currentSettings, { throwOnError: true });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].Revision, 'fallback-r1');
  assert.equal(writes[0].Settings.AutoPauseEnabled, true);
  assert.equal(h.plugin.userConfig.settingsRevision, 'fallback-r2');
});


test('bookmark snapshot loading preserves uppercase record IDs and pairs content with its revision', async t => {
  const h = setup(t, { data: payload({UserSettings: {Bookmark: null, BookmarkSnapshot: {
    Revision: 'snapshot:uppercase', Document: '{"Future":1e400,"Bookmarks":{"Bm_UPPER":{"ItemId":"movie","Timestamp":2.5,"Future":1e-400}}}'
  }}}) });
  await until(() => h.plugin.initialized);
  assert.equal(h.plugin.userConfig.bookmarkRevision, 'snapshot:uppercase');
  assert.deepEqual(Object.keys(h.plugin.userConfig.bookmark.bookmarks), ['Bm_UPPER']);
  assert.equal(h.plugin.userConfig.bookmark.bookmarks.Bm_UPPER.timestamp, 2.5);
  assert.equal(h.plugin.userConfig.bookmarkBinding.userId, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
});

test('the loader decodes a bookmark document field by field and leaves ids and unknown content alone', async t => {
  const h = setup(t, { data: payload({ UserSettings: { Bookmark: null, BookmarkSnapshot: { Revision: 'snapshot:1', Document: storedBookmarks } } }) });
  await until(() => h.plugin.initialized);
  const document = plain(h.plugin.userConfig.bookmark);
  assert.deepEqual(document.bookmarks, readBookmarks);
  for (const [field, value] of Object.entries(readExtras)) assert.deepEqual(document[field], value);
});

// BUG-008: the per-file fallback needs the component-script manifest. A failed manifest request is retried once
// after a delay; if it fails again boot reports one clear error instead of "All component scripts loaded" + FATAL.
function manifestFailure(t, failures, expectedConsoleErrors = [], failure = () => new Error('manifest offline')) {
  let manifestRequests = 0;
  const h = setup(t, { bundle: 'error', expectedConsoleErrors, ajax: async path => {
    if (path.endsWith('/bootstrap')) return payload({ ComponentScripts: null });
    if (path.endsWith('/component-scripts.json')) { if (++manifestRequests <= failures) throw failure(); return modules; }
    throw new Error(`Unexpected endpoint ${path}`);
  } });
  const logs = [], delays = [];
  const setTimer = h.window.setTimeout.bind(h.window);
  for (const level of ['log', 'error']) {
    const write = h.window.console[level].bind(h.window.console);
    h.window.console[level] = (...args) => { logs.push(args.map(String).join(' ')); write(...args); };
  }
  // The retry waits about a second; run it at once and record the requested delay instead.
  h.window.setTimeout = (fn, ms, ...rest) => { delays.push(ms); return setTimer(fn, ms >= 500 ? 0 : ms, ...rest); };
  return { ...h, logs, delays, get manifestRequests() { return manifestRequests; } };
}

test('a component-script manifest that fails once is retried after a delay and the fallback scripts load', async t => {
  const h = manifestFailure(t, 1);
  await until(() => h.plugin.initialized);
  assert.equal(h.manifestRequests, 2);
  assert.ok(h.delays.some(ms => ms >= 500), 'the retry waits before asking again');
  assert.equal(h.scripts.filter(s => modules.some(name => s.src.includes(name))).length, 3);
});

test('a component-script manifest that keeps failing ends boot with one clear error, not "All component scripts loaded"', async t => {
  const h = manifestFailure(t, Infinity, [/CRITICAL INITIALIZATION FAILURE.*component-script manifest/]);
  await until(() => h.logs.some(line => /CRITICAL|FATAL|All components initialized/.test(line)));
  assert.equal(h.manifestRequests, 2, 'one bounded retry');
  assert.equal(h.logs.some(line => line.includes('All component scripts loaded')), false);
  assert.equal(h.logs.filter(line => /CRITICAL|FATAL/.test(line)).length, 1);
  assert.equal(h.logs.some(line => line.includes('All components initialized')), false);
  assert.equal(h.plugin.initialized, undefined);
});

// jellyfin-web's ApiClient.ajax rejects with the fetch Response itself; the boot error ended in "[object Response]".
test('a manifest request that keeps answering an HTTP error names the status in the boot error', async t => {
  const h = manifestFailure(t, Infinity, [/CRITICAL INITIALIZATION FAILURE.*component-script manifest/], () => new Response('Service Unavailable', { status: 503 }));
  await until(() => h.logs.some(line => /CRITICAL/.test(line)));
  const critical = h.logs.find(line => /CRITICAL/.test(line));
  assert.match(critical, /component-script manifest: HTTP 503$/);
  assert.doesNotMatch(critical, /\[object /);
});
