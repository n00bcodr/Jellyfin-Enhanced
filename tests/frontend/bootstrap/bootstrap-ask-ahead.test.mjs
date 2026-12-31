import test from 'node:test';
import assert from 'node:assert/strict';
import { jsonResponse } from '../helpers/harness.mjs';
import { BOOT_MODULES, bootLoader } from '../helpers/loader-harness.mjs';
import { USER_A, USER_B } from '../contracts/fixtures.mjs';

// Jellyfin's web client checks the server it knows before it draws anything: a pause of 100 ms, then three questions, each after the answer to the
// one before. The loader asks them as it starts and hands Jellyfin the server's answers (client/src/bootstrap/loader/ask-ahead.ts).

const AT = 'http://jellyfin.test', PUBLIC = '/System/Info/Public', INFO = '/System/Info', USER = `/Users/${USER_A}`;
const signedIn = (token = 'stored-token') => ({ headers: { Authorization: `MediaBrowser Client="Jellyfin Web", Token="${token}"` } });
const turns = () => new Promise(resolve => setTimeout(resolve, 20));

/** The page with a saved sign-in. `sent` has every request the browser really sent, but for JE's own; `over` runs what the loader does ten seconds later. */
function open(t, { answer = path => ({ path }), ...options } = {}) {
  let late = null;
  const own = {};
  const boot = bootLoader(t, { manifest: BOOT_MODULES, stored: { manualAddressOnly: true }, early: (path, request) => (path.startsWith('/JellyfinEnhanced/') ? new Response('', { status: 503 }) : answer(path, request)),
    ...options, beforeLoader(window) {
      const wait = window.setTimeout;
      window.setTimeout = (run, ms, ...rest) => { if (ms === 10000 && !late) { late = run; return 0; } return wait(run, ms, ...rest); };
      own.fetch = window.fetch;
      own.setTimeout = window.setTimeout;
    } });
  // JE has no answer of its own here and may say so.
  boot.allowConsoleError(/./);
  const questions = () => boot.early.filter(request => !request.path.startsWith('/JellyfinEnhanced/'));
  return Object.assign(boot, { own, over: () => late(), questions, sent: () => questions().map(request => request.path) });
}

test('the three questions are asked as JE starts, and Jellyfin has the server\'s answers without asking again', async t => {
  const boot = open(t), { fetch } = boot.window;
  assert.deepEqual(boot.sent(), [PUBLIC, INFO, USER]);
  assert.ok(boot.questions().every(request => request.url.startsWith(`${AT}/`) && request.authorization === 'MediaBrowser Token="stored-token"'));
  assert.deepEqual(await (await fetch(AT + PUBLIC, { method: 'GET' })).json(), { path: PUBLIC });
  assert.deepEqual(await (await fetch(AT + INFO, signedIn())).json(), { path: INFO });
  assert.deepEqual(await (await fetch(AT + USER, signedIn())).json(), { path: USER });
  // More than one part of Jellyfin asks which server this is.
  assert.deepEqual(await (await fetch(AT + PUBLIC)).json(), { path: PUBLIC });
  assert.equal(boot.sent().length, 3);
  // Later on the two others are asked for a reason: the answers may have changed.
  await fetch(AT + INFO, signedIn());
  await fetch(AT + USER, signedIn());
  assert.deepEqual(boot.sent().slice(3), [INFO, USER]);
});

for (const [label, url, init] of [
  ['with another sign-in', AT + INFO, signedIn('another-token')],
  ['without a sign-in', AT + USER, {}],
  ['about another user', `${AT}/Users/${USER_B}`, signedIn()],
  ['of another server', `http://other.test${INFO}`, signedIn()],
  ['to change something', AT + USER, { method: 'POST', ...signedIn() }],
  ['with something behind the address', `${AT + INFO}?a=1`, signedIn()]
]) test(`a question ${label} goes to the server`, async t => {
  const boot = open(t);
  await boot.window.fetch(url, init);
  assert.equal(boot.questions().at(-1).url, url);
  assert.equal(boot.sent().length, 4);
});

test('an answer that is not a good one is not handed over: Jellyfin asks itself and sees what there is', async t => {
  let bad = true;
  const boot = open(t, { answer: path => {
    if (bad && path === PUBLIC) throw new TypeError('Failed to fetch');
    return bad ? new Response('', { status: 401 }) : jsonResponse({ path });
  } });
  await turns();
  bad = false;
  for (const path of [PUBLIC, INFO, USER]) assert.deepEqual(await (await boot.window.fetch(AT + path, signedIn())).json(), { path });
  assert.deepEqual(boot.sent(), [PUBLIC, INFO, USER, PUBLIC, INFO, USER]);
});

test('a web page a proxy sends with success instead of an answer is not handed over: Jellyfin would take the sign-in for refused and forget it', async t => {
  let away = true;
  const boot = open(t, { answer: path => (away ? new Response('<!DOCTYPE html><title>Back soon</title>', { headers: { 'Content-Type': 'text/html' } }) : jsonResponse({ path })) });
  await turns();
  away = false;
  for (const path of [PUBLIC, INFO, USER]) assert.deepEqual(await (await boot.window.fetch(AT + path, signedIn())).json(), { path });
  assert.deepEqual(boot.sent(), [PUBLIC, INFO, USER, PUBLIC, INFO, USER]);
});

for (const [label, change] of [
  ['the user has signed out', boot => boot.window.localStorage.setItem('jellyfin_credentials', JSON.stringify({ Servers: [{ Id: 'server-a', ManualAddress: AT, UserId: null, AccessToken: null }] }))],
  ['somebody else has signed in', boot => boot.signIn({ user: 'user-b', token: 'new-token' })],
  ['the same user has signed in anew', boot => boot.signIn({ token: 'new-token' })],
  ['what the browser had saved is gone', boot => boot.window.localStorage.clear()]
]) test(`once ${label} in another tab, no answer from before is handed over: the server says whether the old sign-in still holds`, async t => {
  let over = false;
  const boot = open(t, { answer: path => (over ? new Response('', { status: 401 }) : jsonResponse({ path })) });
  await turns();
  over = true;
  change(boot);
  for (const path of [INFO, USER]) assert.equal((await boot.window.fetch(AT + path, signedIn())).status, 401);
  assert.deepEqual(boot.sent(), [PUBLIC, INFO, USER, INFO, USER]);
});

test('which server this is, is nobody\'s secret: that answer is handed over whoever asks, and every time', async t => {
  const boot = open(t);
  // Jellyfin's menu asks with the name of the app and no sign-in.
  for (const init of [{}, { headers: { Authorization: 'MediaBrowser Client="Jellyfin Web", Device="Chrome"' } }, signedIn(), signedIn('another-token')])
    assert.deepEqual(await (await boot.window.fetch(AT + PUBLIC, init)).json(), { path: PUBLIC });
  assert.equal(boot.sent().length, 3);
});

/** Jellyfin's own words for its first question (connectionManager.js `tryReconnect`), and another pause as long. */
const pauses = (window, ran) => {
  window.setTimeout(() => { ran.push('another'); }, 100);
  window.setTimeout(() => { ran.push('/System/Info/Public'); }, 100);
};

test('the pause before the first question is left out where the server has one address only, and no other pause', async t => {
  for (const [stored, first] of [[{ manualAddressOnly: true }, ['/System/Info/Public']], [{}, []]]) {
    const boot = open(t, { stored }), ran = [];
    pauses(boot.window, ran);
    await turns();
    assert.deepEqual(ran, first);
    await new Promise(resolve => setTimeout(resolve, 120));
    assert.deepEqual(ran.sort(), ['/System/Info/Public', 'another']);
  }
});

test('ten seconds later, and from the start where nobody is signed in, the page has the browser\'s own functions', async t => {
  const boot = open(t);
  assert.notEqual(boot.window.fetch, boot.own.fetch);
  boot.over();
  assert.equal(boot.window.fetch, boot.own.fetch);
  assert.equal(boot.window.setTimeout, boot.own.setTimeout);
  await boot.window.fetch(AT + INFO, signedIn());
  assert.equal(boot.sent().length, 4);
  const other = open(t, { stored: undefined });
  assert.equal(other.window.fetch, other.own.fetch);
  assert.equal(other.window.setTimeout, other.own.setTimeout);
});

test('what another script has put around them meanwhile stays', async t => {
  const boot = open(t), { window } = boot, inner = window.setTimeout, ran = [];
  const around = (...args) => boot.own.fetch(...args), later = (...args) => inner(...args);
  window.fetch = around;
  window.setTimeout = later;
  pauses(window, ran);
  await turns();
  assert.deepEqual(ran, ['/System/Info/Public']);
  assert.equal(window.setTimeout, later);
  boot.over();
  assert.equal(window.fetch, around);
  assert.equal(window.setTimeout, later);
});

test('an answer from before a sleep is not handed over, although the timer that drops it has not run yet', async t => {
  const boot = open(t), now = boot.window.Date.now();
  t.mock.method(boot.window.Date, 'now', () => now + 11000);
  assert.deepEqual(await (await boot.window.fetch(AT + INFO, signedIn())).json(), { path: INFO });
  assert.deepEqual(boot.sent(), [PUBLIC, INFO, USER, INFO]);
});
