import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, jsonResponse } from '../../helpers/harness.mjs';

// client/src/features/arr-search/decode.ts: an answer that is not the server's (an empty body, a proxy's page, another
// version) is a failure. It must never read as "nothing here", nor as a change that was made.

const ITEM = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const CONTEXT = {
  kind: 'movie', service: 'radarr', name: 'The Movie', hasIdentity: true, serviceConfigured: true, supportsInteractive: true, canManage: true,
  resolutionComplete: true, targets: [{ instanceName: 'movies', service: 'radarr', revision: 'r1', monitored: false, hasFile: false }], addableInstances: ['second'], errors: []
};

function setup(t, routes) {
  const h = createHarness({
    JE: {
      pluginConfig: { ArrSearchEnabled: true, ArrSearchManageEnabled: true, ToastDuration: 1500, RadarrInstances: [{ Name: 'movies', Url: 'http://r', Enabled: true }] },
      t: (key, params) => params ? `${key}:${Object.values(params).join('|')}` : key,
      helpers: { isAdmin: () => true }
    },
    fetch: async url => {
      const answer = routes[new URL(url).pathname.replace(/^\/JellyfinEnhanced\/arr\/search/, '')];
      return answer === undefined ? jsonResponse({ error: 'no route' }, 404) : jsonResponse(answer);
    }
  });
  t.after(() => h.close());
  for (const file of ['enhanced/config.js', 'core/navigation.js', 'core/session.js', 'core/ui-kit.js', 'core/api-client.js',
    'arr/search/arr-search-core.js', 'arr/search/arr-search-interactive.js', 'arr/search/arr-search-manage.js']) h.load(file);
  const P = h.JE.internals.arrSearch;
  P.timing = { pollMs: 60000, maxPolls: 60 };
  const text = () => h.document.querySelector('.je-as-dialog')?.textContent ?? '';
  const until = async (seen, label) => {
    for (let i = 0; i < 200; i++) { if (seen()) return; await new Promise(resolve => setTimeout(resolve, 5)); }
    assert.fail(`${label}: ${text()}`);
  };
  return { ...h, P, text, until, async done() { P.closeAll(); await new Promise(resolve => setTimeout(resolve, 30)); } };
}

for (const [label, answer] of [['an empty object', {}], ['null', null], ['a list', []], ['another shape', { message: 'hello' }]]) {
  test(`a context answered with ${label} is an error in both dialogs, never "not in Sonarr or Radarr"`, async t => {
    const s = setup(t, { '/context': answer, '/status': { items: [], errors: [], isComplete: true } });
    for (const open of ['openManage', 'openInteractive']) {
      s.P[open](ITEM);
      await s.until(() => s.text().includes('unknown_error'), open);
      assert.ok(!/arr_search_(not_arr_item|no_identity|not_tracked|no_releases)/.test(s.text()), s.text());
      await s.done();
    }
  });

  test(`a release list answered with ${label} is an error, never "no releases"`, async t => {
    const s = setup(t, { '/context': CONTEXT, '/releases': answer });
    s.P.openInteractive(ITEM);
    await s.until(() => s.text().includes('unknown_error'), 'the error');
    assert.ok(!s.text().includes('arr_search_no_releases'), s.text());
    await s.done();
  });
}

test('a monitoring change the answer does not confirm is reported as a failure and the switch goes back', async t => {
  const s = setup(t, { '/context': CONTEXT, '/status': { items: [], errors: [], isComplete: true }, '/monitor': { dispatched: [], errors: [] } });
  s.P.openManage(ITEM);
  const control = () => s.document.querySelector('.je-as-target input[role="switch"]');
  await s.until(control, 'the switch');
  control().checked = true;
  control().dispatchEvent(new s.window.Event('change', { bubbles: true }));
  await s.until(() => s.text().includes('unknown_error'), 'the failure');
  assert.equal(control().checked, false);
  assert.ok(!s.text().includes('arr_search_monitor_on'));
  await s.done();
});

test('a change answered with an unreadable acknowledgement may have been made: a warning, never a success or a failure', async t => {
  const s = setup(t, { '/context': CONTEXT, '/status': { items: [], errors: [], isComplete: true }, '/monitor': {}, '/auto': { ok: 'yes' } });
  await assert.rejects(s.P.setMonitored(ITEM, true, 'movies', 'r1'), error => s.P.isOutcomeUnknown(error));
  await s.P.runAutoSearch(ITEM);
  assert.deepEqual(Array.from(s.document.querySelectorAll('.jellyfin-enhanced-toast')).map(el => el.textContent), ['arr_search_outcome_unknown']);
});
