// One tab, one person after the other: the search with the real session, request layer and Seerr API. A sign-in is Jellyfin's own
// setAuthenticationInfo; the server knows a sign-in by its token and answers 401, without a body, for none and for an ended one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred, englishT, jsonResponse } from '../helpers/harness.mjs';
import { liveFixture } from '../helpers/live.mjs';
import { advance } from '../helpers/runtime/clock.mjs';

const linked = { active: true, userFound: true, jellyseerrUserId: '1', reason: 'linked' }, unlinked = { active: true, userFound: false, reason: 'unlinked' };

async function tab(t, accounts) {
  const now = { user: 'anna', token: 'anna-1' }, valid = new Map([['anna-1', 'anna']]), asked = [], said = [];
  const { live } = liveFixture(); live.seen = () => {};
  const h = createHarness({
    html: '<div id="searchPage"><div class="searchFields"><div class="inputContainer"><input id="searchTextInput"></div></div></div>', url: 'http://jellyfin.test/web/#/home',
    JE: {
      live, pluginConfig: { JellyseerrEnabled: true, JellyseerrShowGenreDiscovery: false }, t: englishT, toast: text => said.push(text), escapeHtml: String,
      helpers: { onBodyMutation: () => ({ disconnect() {} }), onNavigate: () => () => {}, trackUsage() {}, isAdmin: () => false }, cdn: { selfhst: path => `/${path}`, url: () => '/none.png' },
    },
    apiClient: { getCurrentUserId: () => now.user, accessToken: () => now.token, setAuthenticationInfo(token, user) { now.token = token; now.user = user; } },
    async fetch(url, { headers }) {
      const token = /Token="([^"]*)"/.exec(headers.Authorization)[1], who = valid.get(token);
      asked.push(`${new URL(url).pathname.split('/').pop()} as ${who ?? 'nobody'}`);
      if (!who) return new Response(null, { status: 401 });
      return jsonResponse(url.includes('user-status') ? await accounts[who] : {});
    },
  });
  t.after(() => h.close());
  for (const file of ['core/navigation.js', 'core/session.js', 'core/api-client.js', 'core/ui-kit.js']) h.load(file);
  const show = h.JE.toast;
  h.JE.toast = (text, ...rest) => { said.push(text); return show(text, ...rest); };
  for (const file of ['seerr-status.js', 'api.js', 'ui/ui-icons.js', 'ui/ui-styles.js', 'ui/ui-popover.js', 'ui/ui-buttons.js', 'ui/ui-cards.js', 'ui/ui-results.js', 'jellyseerr.js']) h.load(`jellyseerr/${file}`);
  h.JE.initializeJellyseerrScript();
  await advance(500);
  return {
    h, asked, said, valid, api: h.JE.jellyseerrAPI, onScreen: () => h.document.querySelectorAll('.jellyfin-enhanced-toast').length,
    /** As Jellyfin does it: the server ends the sign-in, then the tab forgets it. */
    async signOut() { valid.delete(now.token); h.window.ApiClient.setAuthenticationInfo(null, null); await advance(500); },
    async signIn(user) { valid.set(`${user}-2`, user); h.window.ApiClient.setAuthenticationInfo(`${user}-2`, user); await advance(500); },
  };
}

const escaped = text => text.replaceAll("'", '&#039;');
const statusAsked = s => s.asked.filter(line => line.startsWith('user-status'));

test('between two people nobody is asked about, and the second one is told nothing', async t => {
  const s = await tab(t, { anna: linked, ben: linked });
  assert.deepEqual(statusAsked(s), ['user-status as anna']);
  s.asked.length = 0;
  await s.signOut();
  assert.deepEqual({ asked: s.asked, said: s.said }, { asked: [], said: [] }, 'on the page on which somebody signs in');
  await s.signIn('ben');
  assert.deepEqual({ asked: statusAsked(s), said: s.said }, { asked: ['user-status as ben'], said: [] });
  assert.equal((await s.api.checkUserStatus()).userFound, true);
});

test('a second person without a Seerr account is told so once, the first one back again nothing', async t => {
  const s = await tab(t, { anna: linked, ben: unlinked });
  await s.signOut();
  await s.signIn('ben');
  assert.deepEqual(s.said, [escaped(englishT('seerr_status_unlinked'))]);
  assert.equal(s.onScreen(), 1);
  await s.signOut();
  assert.equal(s.onScreen(), 0, 'what was said to one person is not there for the next');
  await s.signIn('anna');
  assert.equal(s.said.length, 1);
  assert.equal((await s.api.checkUserStatus()).userFound, true);
});

test('what the server still answers about the first person is told to nobody', async t => {
  const late = deferred();
  const s = await tab(t, { anna: late.promise, ben: linked });
  await s.signOut();
  await s.signIn('ben');
  late.resolve(unlinked);
  await advance(500);
  assert.deepEqual(s.said, []);
  assert.equal((await s.api.checkUserStatus()).userFound, true);
});

test('somebody who is signed in and whom the server refuses is still told', async t => {
  const s = await tab(t, { anna: linked });
  s.valid.clear();
  s.api.clearUserStatusCache();
  assert.equal((await s.api.checkUserStatus()).userFound, false);
  assert.equal(s.said.length, 1);
});
