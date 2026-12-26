// What this tree's port adds to upstream's behaviour: nothing is read for a hidden tab, an answer that isn't one is
// "unavailable" (never "nothing in flight"), a user switch ends every surface, and reads never overlap.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SERVER_ID, cardHtml, detailsHtml, fakeServer, hex, holdNext, setupProgress } from '../../helpers/arr-progress.mjs';

const ITEM = '9dbfb432fc735d2d804ec29ba1bc8d7b';
const page = cards => `<div class="page libraryPage">${cards}</div>`;
const movie = extra => ({ kind: 'movie', key: 'movie:tmdb:1', parentId: null, ready: false, versions: 0, fp: null, readyEpisodes: null, next: null, ...extra });
const detailsPage = { html: detailsHtml('Movie', ITEM), hash: `#/details?id=${ITEM}&serverId=${SERVER_ID}` };

/** Hides or shows the browser tab. */
function setHidden(h, hidden) {
  Object.defineProperty(h.document, 'hidden', { configurable: true, get: () => hidden });
  h.document.dispatchEvent(new h.window.Event('visibilitychange'));
}

test('cards that come into view in a hidden tab, or whose retry comes due there, are read once it is shown', async t => {
  const server = fakeServer();
  server.progress.set(hex(1), { mode: 'pct', pct: 20 });
  const h = setupProgress(t, { html: page(cardHtml(hex(1)) + cardHtml(hex(2))), server });
  assert.ok(await h.until(() => h.io.observed().length === 2));
  setHidden(h, true);
  h.io.intersect([h.cards()[0]]);
  await h.sleep(30);
  assert.deepEqual(server.calls, [], 'nothing is asked for a hidden tab');
  setHidden(h, false);
  assert.ok(await h.until(() => h.ring(h.cards()[0])?.textContent === '20%'));
  server.fail.progress = Object.assign(new Error('HTTP 503'), { status: 503 });
  h.io.intersect([h.cards()[1]]);
  assert.ok(await h.until(() => server.count('progress') === 2));
  setHidden(h, true);
  delete server.fail.progress;
  const asked = server.calls.length;
  await h.sleep(60);
  assert.equal(server.calls.length, asked, 'the retry waits');
  setHidden(h, false);
  assert.ok(await h.until(() => server.count('progress') === 3), 'and is made once shown');
});

test('a card batch answer without a list is asked again; the ring shown stays', async t => {
  const server = fakeServer({ next: 0.02 });
  server.progress.set(hex(1), { mode: 'pct', pct: 20 });
  const h = setupProgress(t, { html: page(cardHtml(hex(1))), server });
  assert.ok(await h.until(() => h.io.observed().length === 1));
  h.io.intersect(h.cards());
  assert.ok(await h.until(() => h.ring(h.cards()[0])?.textContent === '20%'));
  const plugin = server.plugin;
  server.plugin = async (path, options) => {
    const answer = await plugin(path, options);
    return path === '/arr/progress' ? { rev: answer.rev, next: answer.next } : answer;
  };
  server.rev = 'r2';
  assert.ok(await h.until(() => server.count('progress') >= 3), 'asked again');
  assert.equal(h.ring(h.cards()[0])?.textContent, '20%', 'not taken as "nothing in flight"');
});

test('a card back in view while its answer is on the way is asked again only when that answer no longer counts', async t => {
  for (const { touched, reads, ring } of [{ touched: false, reads: 1, ring: '20%' }, { touched: true, reads: 2, ring: '40%' }]) {
    const server = fakeServer();
    server.progress.set(hex(1), { mode: 'pct', pct: 20 });
    const h = setupProgress(t, { html: page(cardHtml(hex(1))), server });
    assert.ok(await h.until(() => h.io.observed().length === 1));
    const held = holdNext(server, 'progress');
    h.io.intersect(h.cards());
    assert.ok(await h.until(held.asked));
    h.io.intersect(h.cards(), false);
    server.progress.set(hex(1), { mode: 'pct', pct: 40 });
    if (touched) h.document.dispatchEvent(new h.window.CustomEvent('je-arr-touched', { detail: { itemId: hex(1) } }));
    h.io.intersect(h.cards());
    held.release();
    assert.ok(await h.until(() => h.ring(h.cards()[0])?.textContent === ring), `touched ${touched}: the ring shows ${ring}`);
    await h.sleep(30);
    assert.equal(server.count('progress'), reads, `touched ${touched}: reads`);
  }
});

test('a mode this client does not know draws nothing', async t => {
  const server = fakeServer();
  server.progress.set(hex(1), { mode: '<b>new</b>', pct: 5 });
  const h = setupProgress(t, { html: page(cardHtml(hex(1))), server });
  assert.ok(await h.until(() => h.io.observed().length === 1));
  h.io.intersect(h.cards());
  assert.ok(await h.until(() => h.C.cache.size === 1));
  assert.equal(h.ring(h.cards()[0]), null);
});

test('an item answer that isn\'t one is asked again and the poster\'s ring stays; only an explicit null kind is untracked', async t => {
  for (const body of [{}, { kind: null }, { rev: 'r1' }, { kind: 'album', rev: 'r1' }]) {
    const server = fakeServer();
    server.items.set(ITEM, movie({ next: 0.01 }));
    server.progress.set(ITEM, { mode: 'busy' });
    const h = setupProgress(t, { ...detailsPage, server });
    const rings = () => h.document.querySelectorAll('.detailImageContainer .je-arr-art').length;
    assert.ok(await h.until(() => rings() === 2));
    const plugin = server.plugin;
    let wrong = 0;
    server.plugin = async (path, options) => {
      const answer = await plugin(path, options);
      if (!path.startsWith('/arr/progress/item/')) return answer;
      wrong++;
      return body;
    };
    assert.ok(await h.until(() => wrong >= 2), `${JSON.stringify(body)}: asked again`);
    assert.equal(rings(), 2, `${JSON.stringify(body)}: not taken as "not tracked"`);
    server.plugin = plugin;
    server.items.set(ITEM, { ...movie(), kind: null, progress: null });
    assert.ok(await h.until(() => rings() === 0), 'the server says it is not tracked');
    assert.equal(h.D.state().quiet, true);
    h.D.stop();
  }
});

test('an arrival answer without a usable openItemId is unavailable, never "no successor"', async t => {
  const server = fakeServer();
  const h = setupProgress(t, { server });
  let body;
  server.plugin = async () => body;
  for (body of [{}, { openItemId: 'x' }, { openItemId: 5 }]) {
    assert.equal((await h.P.fetchArrival(ITEM, null, 'movie:tmdb:1')).outcome, 'unavailable', JSON.stringify(body));
  }
  for (body of [{ openItemId: null }, { openItemId: hex(7) }]) {
    const answer = await h.P.fetchArrival(ITEM, null, 'movie:tmdb:1');
    assert.equal(answer.outcome, 'ok');
    assert.equal(answer.data.openItemId, body.openItemId);
  }
});

test('a rev answer without a rev is a failed read: rev is asked again after a pause', async t => {
  const server = fakeServer();
  server.items.set(ITEM, movie());
  const h = setupProgress(t, { ...detailsPage, server });
  assert.ok(await h.until(() => server.count('item') === 1));
  const plugin = server.plugin;
  server.plugin = async (path, options) => { const answer = await plugin(path, options); return path === '/arr/progress/rev' ? {} : answer; };
  h.P.kickRev(0);
  assert.ok(await h.until(() => server.count('rev') >= 3), 'the poller goes on');
});

test('rev is never asked twice at once', async t => {
  const server = fakeServer({ next: 0.01 });
  server.items.set(ITEM, movie());
  const h = setupProgress(t, { ...detailsPage, server });
  assert.ok(await h.until(() => server.count('item') === 1));
  const held = holdNext(server, 'rev');
  h.P.kickRev(0);
  assert.ok(await h.until(held.asked));
  const asked = server.count('rev');
  h.P.kickRev(0);
  void h.P.readRev();
  await h.sleep(40);
  assert.equal(server.count('rev'), asked);
  held.release();
  assert.ok(await h.until(() => server.count('rev') > asked));
});

test('a sign-out ends the details page\'s reads and its ring; the next administrator\'s sign-in reads it again', async t => {
  const server = fakeServer();
  server.items.set(ITEM, movie({ next: 0.01 }));
  server.progress.set(ITEM, { mode: 'busy' });
  const h = setupProgress(t, { ...detailsPage, server });
  const rings = () => h.document.querySelectorAll('.detailImageContainer .je-arr-art').length;
  assert.ok(await h.until(() => rings() === 2 && server.count('item') >= 2));
  h.switchUser({ signedOut: true });
  assert.equal(rings(), 0);
  await h.sleep(10);
  const asked = server.calls.length;
  await h.sleep(50);
  assert.equal(server.calls.length, asked, 'nothing is asked while signed out');
  h.switchUser();
  assert.ok(await h.until(() => rings() === 2), 'the open page is read for the new session');
});

test('the cards surface leaves the details poster\'s ring alone when it stops', async t => {
  const server = fakeServer();
  server.items.set(ITEM, movie());
  server.progress.set(ITEM, { mode: 'busy' });
  const h = setupProgress(t, { ...detailsPage, server });
  assert.ok(await h.until(() => h.document.querySelectorAll('.detailImageContainer .je-arr-art').length === 2));
  h.C.stop();
  assert.equal(h.document.querySelectorAll('.detailImageContainer .je-arr-art').length, 2);
});
