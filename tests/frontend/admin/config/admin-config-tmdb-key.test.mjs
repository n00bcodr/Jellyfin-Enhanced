// je-test: with admin-bare-1
// What the settings page says about the answer to a test of the TMDB key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { settle, sharePage } from '../../helpers/admin-config-page.mjs';

const shown = sharePage();

/** The message after a test of the key that the server answers with `status` and `body`. */
async function tested(t, status, body) {
  const h = await shown(t, {
    saved: { TMDB_API_KEY: 'key' },
    ajax: ({ url }) => (url.includes('/tmdb/validate') ? Promise.reject({ status, json: async () => body }) : undefined),
    wait: 60,
  });
  h.document.querySelector('.testTmdbBtn').dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await settle(h.window, 60);
  // The page's own dialog replaces Jellyfin's.
  const said = [...h.document.querySelectorAll('.jea-dialog .jea-dialog-body')];
  assert.equal(said.length, 1);
  return said[0].textContent;
}

test('the TMDB test says when something else answered in TMDB\'s place', async (t) => {
  const said = await tested(t, 502, { ok: false, code: 'NotTmdb', message: 'Something between this server and TMDB answered in its place.' });
  assert.match(said, /^Something between this server and TMDB answered in its place\..*the key was not tested/);
});

test('the TMDB test still says every other answer in its own words', async (t) => {
  assert.match(await tested(t, 401, { message: 'Invalid API Key.' }), /The API key is invalid/);
});

test('TMDB\'s own disturbance is not blamed on the network', async (t) => {
  assert.match(await tested(t, 500, { ok: false, code: 'TmdbError', message: 'Failed to connect to TMDB.' }), /^TMDB.* answered with error 500\. Try again later/);
});
