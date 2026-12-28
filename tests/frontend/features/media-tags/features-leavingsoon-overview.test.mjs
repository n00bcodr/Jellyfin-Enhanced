import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../../helpers/harness.mjs';

// Upstream c917329b (tests/frontend/features/features-leavingsoon-overview.test.mjs): the Leaving soon page's On hold and
// Recently removed sections for administrators on Reclaimerr. Here the page is client/src/features/media-tags/leaving-soon,
// shipped as extras/leavingsoon-page.js.

const A = 'a'.repeat(32);

const WORDS = {
  leavingsoon_hold_active_protection: 'Protected in Reclaimerr',
  leavingsoon_hold_unknown: 'Held by Reclaimerr',
  leavingsoon_held_blocked: 'Blocked',
  leavingsoon_held_failed: 'Failed',
  leavingsoon_removed_deleted: 'Deleted',
  leavingsoon_removed_moved: 'Moved',
  leavingsoon_scope_version: 'One version',
  leavingsoon_scope_season: 'Season {season}',
  leavingsoon_overview_problem: 'Reclaimerr: {reason}',
  leavingsoon_held_title: 'On hold ({count})',
};

/** The Leaving soon page with the list route and Reclaimerr's overview route mocked (`overview` may be a function or an error to throw). */
function setup(t, data, overview) {
  const calls = [];
  const h = createHarness({
    html: '<div id="host"></div>',
    JE: {
      pluginConfig: { LeavingSoonPageEnabled: true, LeavingSoonProvider: 'reclaimerr', ToastDuration: 1500 },
      t: (key, params) => (WORDS[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => params?.[name] ?? ''),
      session: { onUserChange: () => {} },
    },
    apiClient: {
      ajax: async ({ type, url }) => {
        const u = new URL(url);
        const path = u.pathname.replace('/JellyfinEnhanced/', '');
        calls.push({ type, path, query: u.search });
        if (path === 'leaving-soon/list') return data;
        if (path === 'reclaimerr/overview') {
          if (overview instanceof Error) throw overview;
          return typeof overview === 'function' ? overview() : overview;
        }
        return { ok: true };
      },
    },
  });
  t.after(() => h.close());
  for (const file of ['enhanced/config.js', 'core/ui-kit.js', 'core/dom-observer.js', 'tags/tag-item-menu.js', 'extras/leavingsoon-page.js', 'extras/leavingsoon-custom-tab.js']) h.load(file);
  const settle = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
  const $ = (sel) => h.document.querySelector(sel);
  const $$ = (sel) => Array.from(h.document.querySelectorAll(sel));
  return { ...h, calls, settle, $, $$ };
}

const base = { provider: 'reclaimerr', admin: true, canRequest: true, actions: true, requests: [], mine: [], items: [] };

const overview = {
  problems: ['Blocked scheduled deletions could not be read: HTTP 403'],
  held: [
    { kind: 'candidate', id: 7, title: 'Show', year: 2020, mediaType: 'series', scope: 'season', seasonNumber: 2, state: 'blocked', size: 1073741824,
      reasons: [{ code: 'active_protection', seasonNumber: 2 }, { code: 'something_new' }] },
    { kind: 'candidate', id: 8, title: 'Two Versions', year: 2024, mediaType: 'movie', scope: 'version', state: 'blocked', reasons: [{ code: 'scheduled_deletion' }] },
    { kind: 'schedule', id: 11, title: 'Film', year: 2026, mediaType: 'movie', scope: 'movie', state: 'failed', reasons: [], error: 'The user who scheduled this deletion no longer exists', itemId: A },
  ],
  removed: [
    { id: 'e1', action: 'deleted', at: '2026-11-01T00:00:00+00:00', title: 'Gone', mediaType: 'series', seasonNumber: 3 },
    { id: 'e2', action: 'moved', at: '2026-11-02T00:00:00+00:00', title: 'Shifted', mediaType: 'movie' },
  ],
};

test('an administrator sees what Reclaimerr holds back, why, and what it removed lately', async t => {
  const h = setup(t, base, overview);
  h.JE.leavingSoonPage.renderForCustomTab(h.$('#host'));
  await h.settle();

  const [held, removed] = h.$$('.je-ls-section');
  assert.equal(held.querySelector('h3').textContent, 'pause_circleOn hold (3)');
  const rows = Array.from(held.querySelectorAll('.je-ls-row'));
  assert.equal(rows.length, 3);
  assert.equal(rows[0].querySelector('.je-ls-chip').textContent, 'Blocked');
  assert.equal(rows[0].querySelector('.je-ls-chip').className.includes('warn'), true);
  // A candidate's title already ends in its season or episode, so only reasons are said; a reason it does not know is said generically.
  assert.equal(rows[0].querySelector('.je-ls-sub').textContent, 'Protected in Reclaimerr (Season 2) · Held by Reclaimerr · 1.0 GB');
  assert.match(rows[1].querySelector('.je-ls-sub').textContent, /^One version/, 'one movie version is named');
  assert.equal(rows[2].querySelector('.je-ls-chip').textContent, 'Failed');
  assert.equal(rows[2].querySelector('.je-ls-chip').className.includes('urgent'), true);
  assert.equal(rows[2].querySelector('.je-ls-sub').textContent, 'The user who scheduled this deletion no longer exists');
  assert.equal(rows[2].querySelector('.je-ls-name').getAttribute('role'), 'link', 'a title this server has opens');
  assert.equal(rows[0].querySelector('.je-ls-name').getAttribute('role'), null, 'a candidate names no Jellyfin item');
  assert.deepEqual(rows.map(row => row.querySelectorAll('.focusable').length), [0, 0, 1], 'a TV remote stops where there is something to open');

  const gone = Array.from(removed.querySelectorAll('.je-ls-row'));
  assert.deepEqual(gone.map(r => r.querySelector('.je-ls-chip').textContent), ['Deleted', 'Moved']);
  assert.match(gone[0].querySelector('.je-ls-sub').textContent, /^Season 3 · /);
  assert.equal(h.$('.je-ls-notice').textContent, 'Reclaimerr: Blocked scheduled deletions could not be read: HTTP 403', 'a half that could not be read is said, with its reason');
});

test('what was removed a moment ago is said to be, wherever the browser is: Reclaimerr writes these times in UTC without saying so', async t => {
  const home = process.env.TZ;
  t.after(() => { if (home === undefined) delete process.env.TZ; else process.env.TZ = home; });
  for (const zone of ['Asia/Tokyo', 'America/Los_Angeles']) {
    process.env.TZ = zone;
    const at = new Date(Date.now() - 1000).toISOString().replace('Z', '');
    const h = setup(t, base, { ...overview, held: [], removed: [{ id: 'e3', action: 'deleted', at, title: 'Gone', mediaType: 'movie' }] });
    h.JE.leavingSoonPage.renderForCustomTab(h.$('#host'));
    await h.settle();
    assert.equal(h.$('.je-ls-row .je-ls-sub').textContent, 'requests_just_now', zone);
  }
});

test('a failed answer clears the sections instead of leaving an old one that looks current', async t => {
  let answer = overview;
  const h = setup(t, base, () => { if (answer instanceof Error) throw answer; return answer; });
  h.JE.leavingSoonPage.renderForCustomTab(h.$('#host'));
  await h.settle();
  assert.equal(h.$$('.je-ls-row').length > 0, true);
  answer = new Error('down');
  h.$('.je-page-refresh').click();
  await h.settle();
  assert.equal(h.$$('.je-ls-row').length, 0);
});

test('the holds are asked for afresh after a manual refresh and may be reused on the timer; a failed answer clears the sections', async t => {
  const h = setup(t, base, new Error('boom'));
  h.JE.leavingSoonPage.renderForCustomTab(h.$('#host'));
  await h.settle();
  assert.ok(h.$('.je-ls'), 'the list is drawn even though the overview failed');
  assert.equal(h.$$('.je-ls-row').length, 0);
  assert.equal(h.calls.find(c => c.path === 'reclaimerr/overview').query, '?fresh=true');
});

test('nobody but an administrator on Reclaimerr asks for the overview', async t => {
  for (const data of [{ ...base, admin: false }, { ...base, provider: 'maintainerr' }]) {
    const h = setup(t, data, overview);
    h.JE.leavingSoonPage.renderForCustomTab(h.$('#host'));
    await h.settle();
    assert.equal(h.calls.some(c => c.path === 'reclaimerr/overview'), false);
    assert.equal(h.$$('.je-ls-row').length, 0);
  }
});
