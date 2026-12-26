// What the feed of Catch Up asks for and what it changes on screen. Counted, not timed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../../helpers/harness.mjs';
import { changesIn } from '../../helpers/on-screen.mjs';
import { advance, settle } from '../../helpers/runtime/clock.mjs';

test('Catch Up: the administrators\' feed changes only what is new, and is not read while the window is hidden', async t => {
  let events = [{ ts: '2026-11-01T10:00:00Z', user: 'pat', type: 'swipe', action: 'watched', itemName: 'Film a' }];
  const asked = [];
  const h = createHarness({ html: '<main></main>', apiClient: { getCurrentUserId: () => 'admin', getUrl: path => `http://one.test${path}` },
    JE: { pluginConfig: { CatchUpEnabled: true, CatchUpLogEnabled: true }, internals: {}, t: () => '', toast() {}, session: { getEpoch: () => 0, isCurrent: () => true, onUserChange() {} },
      core: { ui: { skeletonGridHtml: () => '' }, api: {
        plugin: async path => { if (!path.startsWith('/catchup/events')) return { items: [] }; asked.push(path); return { events: structuredClone(events), users: ['pat'], total: events.length }; },
        jf: async path => path === '/Users/Me' ? { Policy: { IsAdministrator: true } } : { Items: [] } } } } });
  t.after(() => h.close());
  Object.defineProperty(h.window, 'innerWidth', { configurable: true, value: 1920 });
  let visibility = 'visible'; Object.defineProperty(h.document, 'visibilityState', { configurable: true, get: () => visibility });
  for (const file of ['core', 'styles', 'deck', 'activity', 'page']) h.load(`enhanced/catchup/catchup-${file}.js`);
  h.JE.catchUpPage.renderPage(h.document.querySelector('main')); await settle();
  const rows = () => [...h.document.querySelectorAll('.arow')], known = rows();
  assert.equal(known.length, 1);
  const feed = known[0].parentElement, changes = changesIn(h, feed);
  await advance(10_000); await settle();
  assert.deepEqual([asked.length, changes.length], [2, 0], 'read again, nothing touched');
  events = [{ ts: '2026-11-01T10:05:00Z', user: 'pat', type: 'swipe', action: 'dismiss', itemName: 'Film b' }, ...events];
  await advance(10_000); await settle();
  assert.deepEqual([rows().length, rows()[1]], [2, known[0]]);
  visibility = 'hidden'; await advance(60_000);
  assert.equal(asked.length, 3);
});

test('Catch Up: what was done is said in the user\'s language, on the filters and in the feed', async t => {
  const words = { catchup_stamp_watched: 'GESEHEN', catchup_stamp_dismiss: 'VERWERFEN', catchup_stamp_watchlist: 'MERKLISTE', catchup_stamp_open: 'ÖFFNEN', maintainerr_undo: 'Rückgängig' };
  const events = [{ ts: '2026-11-01T10:00:00Z', user: 'pat', type: 'undo', action: 'undo', undoOf: 'watched', itemName: 'Film a' }, { ts: '2026-11-01T09:00:00Z', user: 'pat', type: 'swipe', action: 'dismiss', itemName: 'Film b' }];
  const h = createHarness({ html: '<main></main>', apiClient: { getCurrentUserId: () => 'admin', getUrl: path => `http://one.test${path}` },
    JE: { pluginConfig: { CatchUpEnabled: true, CatchUpLogEnabled: true }, internals: {}, t: key => words[key] ?? '', toast() {}, session: { getEpoch: () => 0, isCurrent: () => true, onUserChange() {} },
      core: { ui: { skeletonGridHtml: () => '' }, api: { plugin: async path => path.startsWith('/catchup/events') ? { events, users: ['pat'], total: 2 } : { items: [] },
        jf: async path => path === '/Users/Me' ? { Policy: { IsAdministrator: true } } : { Items: [] } } } } });
  t.after(() => h.close());
  Object.defineProperty(h.window, 'innerWidth', { configurable: true, value: 1920 });
  for (const file of ['core', 'styles', 'deck', 'activity', 'page']) h.load(`enhanced/catchup/catchup-${file}.js`);
  h.JE.catchUpPage.renderPage(h.document.querySelector('main')); await settle();
  assert.deepEqual([...h.document.querySelectorAll('.chip')].map(chip => chip.textContent), ['gesehen', 'verwerfen', 'merkliste', 'öffnen', 'rückgängig']);
  assert.deepEqual([...h.document.querySelectorAll('.arow .tag')].map(tag => tag.textContent), ['rückgängig: gesehen', 'verwerfen']);
});

test('Catch Up: only a theme JE knows gives it a text colour; else it is Jellyfin\'s, which a light theme makes dark', t => {
  const themer = { activeTheme: { key: 'jellyfish' }, getThemeVariables: () => ({ primaryAccent: '#123456', panelBg: 'linear-gradient(#000, #111)', textColor: '#FFFFFF' }) };
  const h = createHarness({ JE: { pluginConfig: { CatchUpEnabled: true }, internals: {}, t: () => '', themer, session: { getEpoch: () => 0, isCurrent: () => true, onUserChange() {} }, core: { ui: {}, api: {} } } });
  t.after(() => h.close());
  for (const file of ['core', 'styles']) h.load(`enhanced/catchup/catchup-${file}.js`);
  const text = () => { h.JE.internals.catchUp.injectStyles(); return h.document.documentElement.style.getPropertyValue('--je-catchup-text'); };
  assert.equal(text(), '#FFFFFF');
  themer.activeTheme = { key: 'default' };
  assert.equal(text(), '');
  assert.equal(h.document.documentElement.style.getPropertyValue('--je-catchup-accent'), '#123456');
});
