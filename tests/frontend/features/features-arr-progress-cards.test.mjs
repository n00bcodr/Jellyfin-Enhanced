// Download progress on artwork (D95), administrators only: the ring on library cards. Cards are read once
// they come into view, in batches of at most 200 ids (R1); the cards in view follow the server's `rev` (R2)
// and are read again when it changes, so an idle grid notices a download started elsewhere without being
// scrolled; an item-menu write drops that item's answer; a percentage change updates the ring in place.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SERVER_ID, cardHtml, detailsHtml, fakeServer, hex, holdNext, httpError, queueNext, setupProgress } from '../helpers/arr-progress.mjs';

const page = cards => `<div class="page libraryPage">${cards}</div>`;

/** A grid of `n` movie cards with all of them in view. */
async function grid(t, n, options = {}) {
  const ids = Array.from({ length: n }, (_, i) => hex(i + 1));
  const h = setupProgress(t, { html: page(ids.map(id => cardHtml(id, options.type || 'Movie')).join('')), ...options });
  assert.ok(await h.until(() => h.io.observed().length === n), 'every card is watched');
  h.io.intersect(h.cards());
  return { h, ids };
}

test('D95: a card shows the percentage, a spinner when unknown, a full ring while almost ready, nothing when ready', async t => {
  const server = fakeServer();
  const ids = [hex(1), hex(2), hex(3), hex(4), hex(5)];
  server.progress.set(ids[0], { mode: 'pct', pct: 41.6 });
  server.progress.set(ids[1], { mode: 'busy' });
  server.progress.set(ids[2], { mode: 'almost' });
  server.progress.set(ids[4], { mode: 'pct', pct: 12, upgrade: true });
  const { h } = await grid(t, 5, { server });
  assert.ok(await h.until(() => h.server.count('progress') === 1 && !!h.ring(h.cards()[0])));
  const [pct, busy, almost, ready, upgrade] = h.cards().map(h.ring);
  assert.equal(pct.querySelector('.je-arr-art-text').textContent, '42%');
  assert.equal(pct.getAttribute('aria-label'), 'Downloading 42%');
  assert.equal(pct.getAttribute('role'), 'img');
  assert.ok(busy.classList.contains('je-arr-art-busy'));
  assert.equal(busy.querySelector('.je-arr-art-text').textContent, 'download');
  assert.equal(busy.getAttribute('aria-label'), 'Downloading');
  assert.ok(almost.classList.contains('je-arr-art-almost'));
  assert.equal(almost.getAttribute('aria-label'), 'Almost ready');
  assert.equal(almost.querySelector('.je-arr-art-bar').getAttribute('stroke-dasharray').split(' ')[0], almost.querySelector('.je-arr-art-bar').getAttribute('stroke-dasharray').split(' ')[1], 'a full ring');
  assert.equal(ready, null, 'nothing in flight: no ring');
  assert.ok(upgrade.classList.contains('je-arr-art-upgrade'), 'a better copy of a title already here: the same ring');
  assert.ok(!pct.classList.contains('je-arr-art-upgrade'));
  const css = h.document.getElementById('je-arr-progress-styles').textContent;
  assert.match(css, /\.je-arr-art \{ position: absolute; inset: 0;[^}]*pointer-events: none;/, 'over the image, out of the flow, never takes a click');
  assert.match(css, /\.je-arr-art\.je-arr-art-upgrade \{ background: transparent; \}/, 'an upgrade does not dim the artwork');
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \.je-arr-art-busy svg, \.je-arr-art-almost \.je-arr-art-ring \{ animation: none; \}/);
  assert.match(css, /\.je-arr-art\[data-je-arr-paused\] svg[^{]*\{ animation-play-state: paused; \}/, 'off-screen rings stand still');
});

test('a waiting download shows its own still ring, icon and label', async t => {
  const server = fakeServer();
  const modes = [['delayed', 'schedule', 'Delayed'], ['paused', 'pause', 'Paused'],
    ['unavailable', 'cloud_off', 'Download client unavailable'], ['warning', 'warning', 'Needs attention']];
  modes.forEach(([mode], i) => server.progress.set(hex(i + 1), { mode }));
  const { h } = await grid(t, 4, { server });
  assert.ok(await h.until(() => h.cards().every(card => !!h.ring(card))));
  const css = h.document.getElementById('je-arr-progress-styles').textContent;
  h.cards().map(h.ring).forEach((ring, i) => {
    const [mode, icon, label] = modes[i];
    assert.ok(ring.classList.contains(`je-arr-art-${mode}`));
    assert.equal(ring.querySelector('.je-arr-art-text').textContent, icon);
    assert.equal(ring.getAttribute('aria-label'), label);
    assert.doesNotMatch(css, new RegExp(`\\.je-arr-art-${mode}[^{}]*\\{[^}]*animation`), 'the ring stands still');
  });
});

test('regression F3: a percentage change updates the same ring in place and makes no new nodes', async t => {
  const server = fakeServer();
  server.progress.set(hex(1), { mode: 'pct', pct: 10 });
  const { h } = await grid(t, 1, { server });
  assert.ok(await h.until(() => !!h.ring(h.cards()[0])));
  const art = h.ring(h.cards()[0]);
  const svg = art.querySelector('svg');
  const text = art.querySelector('.je-arr-art-text').firstChild;
  let created = 0;
  const { document } = h;
  const make = document.createElement.bind(document);
  const makeNS = document.createElementNS.bind(document);
  document.createElement = (...a) => { created++; return make(...a); };
  document.createElementNS = (...a) => { created++; return makeNS(...a); };
  const added = [];
  const watcher = new h.window.MutationObserver(records => records.forEach(r => added.push(...r.addedNodes)));
  watcher.observe(art, { childList: true, subtree: true });
  h.P.paintArtwork(art.parentElement, { mode: 'pct', pct: 72 });
  await Promise.resolve();
  watcher.disconnect();
  assert.equal(h.ring(h.cards()[0]), art);
  assert.equal(art.querySelector('svg'), svg);
  assert.equal(art.querySelector('.je-arr-art-text').firstChild, text, 'the same text node');
  assert.equal(art.dataset.jeArrArt, 'pct:72');
  assert.equal(art.querySelector('.je-arr-art-text').textContent, '72%');
  assert.equal(created, 0, 'no candidate overlay is allocated then discarded');
  assert.deepEqual(added, [], 'no node is added');
  // The same state again touches nothing; ready removes it.
  assert.equal(h.P.paintArtwork(art.parentElement, { mode: 'pct', pct: 72.2 }), true);
  assert.equal(h.P.paintArtwork(art.parentElement, null), false);
  assert.equal(h.ring(h.cards()[0]), null);
});

test('cards in view are read in one low-priority batch per burst of at most 200 ids', async t => {
  const { h } = await grid(t, 250);
  assert.ok(await h.until(() => h.server.count('progress') === 2));
  const sizes = h.server.of('progress').map(c => c.options.body.ids.length).sort((a, b) => b - a);
  assert.deepEqual(sizes, [200, 50]);
  assert.ok(h.server.of('progress').every(c => c.options.method === 'POST' && c.options.priority === 'low'));
  // Scrolling back to cards read a moment ago costs nothing.
  h.io.intersect(h.cards(), false);
  h.io.intersect(h.cards());
  await h.sleep(20);
  assert.equal(h.server.count('progress'), 2);
});

test('an idle grid notices a grab made elsewhere through rev, without scrolling', async t => {
  const server = fakeServer({ next: 0.02 });
  const { h, ids } = await grid(t, 3, { server });
  assert.ok(await h.until(() => h.server.count('progress') === 1));
  assert.ok(await h.until(() => h.server.count('rev') >= 2), 'rev is asked every `next`');
  assert.equal(h.server.count('progress'), 1, 'an unchanged rev reads nothing');
  assert.equal(h.cards().filter(h.ring).length, 0);
  // Someone grabs a release in Sonarr's own UI: the server's rev moves.
  server.progress.set(ids[1], { mode: 'pct', pct: 3 });
  server.rev = 'r2';
  assert.ok(await h.until(() => !!h.ring(h.cards()[1])), 'the card shows the download');
  const reread = h.server.of('progress')[1].options.body.ids;
  assert.deepEqual([...reread].sort(), [...ids].sort(), 'every card in view is read again');
  assert.equal(h.ring(h.cards()[1]).textContent, '3%');
  // It moves along, then is ready.
  server.progress.set(ids[1], { mode: 'pct', pct: 64 });
  server.rev = 'r3';
  assert.ok(await h.until(() => h.ring(h.cards()[1])?.textContent === '64%'));
  server.progress.delete(ids[1]);
  server.rev = 'r4';
  assert.ok(await h.until(() => !h.ring(h.cards()[1])), 'gone once ready');
});

test('rev is not followed with no card in view, and stops for a hidden tab', async t => {
  const server = fakeServer({ next: 0.02 });
  const { h } = await grid(t, 2, { server });
  assert.ok(await h.until(() => h.server.count('rev') >= 1));
  h.io.intersect(h.cards(), false);
  await h.sleep(40);
  const asked = h.server.count('rev');
  await h.sleep(60);
  assert.equal(h.server.count('rev'), asked, 'nothing in view: no polling');
  // Back in view, but the tab is hidden: still nothing until it is shown again.
  Object.defineProperty(h.document, 'hidden', { configurable: true, get: () => true });
  h.io.intersect(h.cards());
  h.P.kickRev(0);
  await h.sleep(60);
  assert.equal(h.server.count('rev'), asked, 'a hidden tab does not poll');
  Object.defineProperty(h.document, 'hidden', { configurable: true, get: () => false });
  h.document.dispatchEvent(new h.window.Event('visibilitychange'));
  assert.ok(await h.until(() => h.server.count('rev') > asked), 'shown again: asks at once');
});

test('a successful Search, grab, add or monitor from the item menu drops that card\'s answer and reads it again', async t => {
  const server = fakeServer();
  const { h, ids } = await grid(t, 2, { server });
  assert.ok(await h.until(() => h.server.count('progress') === 1));
  server.progress.set(ids[0], { mode: 'busy' });
  h.document.dispatchEvent(new h.window.CustomEvent('je-arr-touched', { detail: { itemId: ids[0] } }));
  assert.ok(await h.until(() => !!h.ring(h.cards()[0])));
  assert.deepEqual([...h.server.of('progress')[1].options.body.ids], [ids[0]], 'only that item');
  assert.ok(await h.until(() => h.server.count('rev') >= 1), 'and rev is asked soon after');
});

test('regression pf1-F2: after an item-menu write, rev is asked every few seconds for a minute, then at the server\'s pace', async t => {
  // The server answers next=30 s; before pf1 the grab's row (listed by the arr seconds later) waited a whole `next`.
  const server = fakeServer({ next: 30 });
  const { h, ids } = await grid(t, 1, { server });
  assert.ok(await h.until(() => h.server.count('progress') === 1));
  await h.sleep(30);
  const idle = h.server.count('rev');
  await h.sleep(60);
  assert.equal(h.server.count('rev'), idle, 'nothing written: next=30 s is followed');
  h.document.dispatchEvent(new h.window.CustomEvent('je-arr-touched', { detail: { itemId: ids[0] } }));
  assert.ok(await h.until(() => h.server.count('rev') >= idle + 4), 'asked again and again inside the window');
  server.progress.set(ids[0], { mode: 'pct', pct: 3 });
  server.rev = 'r2';
  assert.ok(await h.until(() => h.ring(h.cards()[0])?.textContent === '3%'), 'the new row shows without waiting for next');
  await h.sleep(160);
  const after = h.server.count('rev');
  await h.sleep(80);
  assert.ok(h.server.count('rev') <= after + 1, 'the window ended: back to the server\'s next');
});

test('arr-search-core announces its successful writes, never a failed one', async t => {
  const server = fakeServer();
  const touched = [];
  server.extra['/arr/search/grab'] = () => ({ ok: true });
  server.extra['/arr/search/auto'] = () => ({ dispatched: [{ instanceName: 'tv', commandName: 'x' }], errors: [] });
  server.extra['/arr/search/monitor'] = () => ({ dispatched: [], errors: [{ instanceName: 'tv', reason: 'no' }] });
  server.extra['/arr/search/add'] = () => ({ ok: true });
  const h = setupProgress(t, { server });
  h.document.addEventListener('je-arr-touched', e => touched.push(e.detail.itemId));
  h.load('arr/search/arr-search-core.js');
  const S = h.JE.internals.arrSearch;
  await S.grab(hex(1), 'k');
  await S.autoSearch(hex(2));
  await S.setMonitored(hex(3), true, 'tv');
  await S.addItem({ itemId: hex(4), instanceName: 'tv', qualityProfileId: 1, rootFolderPath: '/tv' });
  assert.deepEqual(touched, [hex(1), hex(2), hex(4)], 'a monitor change no instance took is not a write');
});

test('R1 answering "disabled" removes every ring and stops reading cards', async t => {
  const server = fakeServer({ next: 0.02 });
  server.progress.set(hex(1), { mode: 'pct', pct: 50 });
  const { h } = await grid(t, 2, { server });
  assert.ok(await h.until(() => !!h.ring(h.cards()[0])));
  server.fail.progress = httpError(404, 'disabled');
  server.rev = 'r2';
  assert.ok(await h.until(() => !h.ring(h.cards()[0])), 'the ring goes');
  const asked = h.server.calls.length;
  h.io.intersect(h.cards());
  await h.sleep(60);
  assert.equal(h.server.calls.length, asked, 'nothing more is asked');
  assert.equal(h.P.ringOn(), false);
});

test('a failed batch is asked again after a pause; the ring it showed stays meanwhile', async t => {
  const server = fakeServer({ next: 0.02 });
  server.progress.set(hex(1), { mode: 'pct', pct: 20 });
  const { h } = await grid(t, 1, { server });
  assert.ok(await h.until(() => !!h.ring(h.cards()[0])));
  server.fail.progress = httpError(503);
  server.progress.set(hex(1), { mode: 'pct', pct: 30 });
  server.rev = 'r2';
  assert.ok(await h.until(() => h.server.count('progress') >= 2));
  assert.equal(h.ring(h.cards()[0]).textContent, '20%', 'unavailable is never "nothing in flight"');
  delete server.fail.progress;
  assert.ok(await h.until(() => h.ring(h.cards()[0])?.textContent === '30%'));
});

test('a user switch drops every ring and answer; a non-administrator gets nothing read', async t => {
  const server = fakeServer();
  server.progress.set(hex(1), { mode: 'pct', pct: 50 });
  const { h } = await grid(t, 1, { server });
  assert.ok(await h.until(() => !!h.ring(h.cards()[0])));
  h.state.admin = false;
  h.switchUser();
  assert.equal(h.ring(h.cards()[0]), null);
  const asked = h.server.calls.length;
  h.io.intersect(h.cards());
  await h.sleep(30);
  assert.equal(h.server.calls.length, asked);

  const other = setupProgress(t, { html: page(cardHtml(hex(1))), admin: false, server: fakeServer() });
  await other.sleep(20);
  assert.equal(other.io.observed().length, 0, 'not started for a non-administrator');
  assert.equal(other.document.getElementById('je-arr-progress-styles'), null);
  assert.deepEqual(other.server.calls, []);
});

test('with the ring off on the server, cards are never read (arrival alone runs on details pages)', async t => {
  const h = setupProgress(t, { html: page(cardHtml(hex(1))), config: { ArrProgressActive: false, ArrArrivalActive: true } });
  await h.sleep(20);
  assert.equal(h.io.observed().length, 0);
  assert.deepEqual(h.server.calls, []);
});

test('leaving a page drops what only it showed; season and episode cards ring too, other types never', async t => {
  const server = fakeServer();
  server.progress.set(hex(1), { mode: 'busy' });
  server.progress.set(hex(2), { mode: 'almost' });
  const h = setupProgress(t, { server, html: page(cardHtml(hex(1), 'Season') + cardHtml(hex(2), 'Episode') + cardHtml(hex(3), 'BoxSet')) });
  assert.ok(await h.until(() => h.io.observed().length === 2), 'a BoxSet card is not watched');
  h.io.intersect(h.cards());
  assert.ok(await h.until(() => h.cards().filter(h.ring).length === 2));
  assert.equal(h.C.cache.size, 2);
  h.document.querySelector('.page').innerHTML = cardHtml(hex(9));
  h.navigate('#/movies');
  assert.equal(h.C.cache.size, 0);
});

test('regression R1-7: a "disabled" R1 reply from the previous session never switches the ring off for the next one', async t => {
  const server = fakeServer({ next: 0.02 });
  server.progress.set(hex(1), { mode: 'pct', pct: 40 });
  const held = holdNext(server, 'progress', httpError(404, 'disabled'));
  const { h } = await grid(t, 1, { server });
  assert.ok(await h.until(held.asked), 'the first session\'s read is out');
  // Another administrator signs in (or the server changes) with the ring on there.
  h.switchUser();
  assert.ok(await h.until(() => h.io.observed().length === 1));
  h.io.intersect(h.cards());
  assert.ok(await h.until(() => h.ring(h.cards()[0])?.textContent === '40%'), 'the new session reads and rings');
  held.release();
  await h.sleep(30);
  assert.equal(h.P.ringOn(), true, 'the old session\'s "disabled" is dropped');
  assert.equal(h.ring(h.cards()[0])?.textContent, '40%', 'the current ring stays');
  server.progress.set(hex(1), { mode: 'pct', pct: 60 });
  server.rev = 'r2';
  assert.ok(await h.until(() => h.ring(h.cards()[0])?.textContent === '60%'), 'and keeps following rev');
});

test('regression R1-7: a "disabled" R2 reply from the previous session never stops either feature, nor the poller, for the next one', async t => {
  const server = fakeServer({ next: 0.02 });
  server.progress.set(hex(1), { mode: 'pct', pct: 40 });
  const { h } = await grid(t, 1, { server });
  assert.ok(await h.until(() => h.server.count('progress') === 1));
  const held = holdNext(server, 'rev', httpError(404, 'disabled'));
  assert.ok(await h.until(held.asked), 'the first session\'s rev read is out');
  h.switchUser();
  assert.ok(await h.until(() => h.io.observed().length === 1));
  h.io.intersect(h.cards());
  assert.ok(await h.until(() => h.ring(h.cards()[0])?.textContent === '40%'), 'the new session reads and rings');
  // The old read stays out past the new session's first rev read (next = 20 ms).
  await h.sleep(60);
  held.release();
  await h.sleep(30);
  assert.equal(h.P.ringOn(), true, 'the ring stays on');
  assert.equal(h.P.arrivalOn(), true, 'arrival stays on');
  server.progress.set(hex(1), { mode: 'pct', pct: 60 });
  server.rev = 'r2';
  assert.ok(await h.until(() => h.ring(h.cards()[0])?.textContent === '60%'), 'the new session\'s rev poller still runs');
});

test('regression R1-7: a "disabled" R4 reply from the previous session never switches arrival off for the next one', async t => {
  const server = fakeServer();
  const h = setupProgress(t, { server });
  const held = holdNext(server, 'arrival', httpError(404, 'disabled'));
  const reply = h.P.fetchArrival(hex(1), null, null);
  assert.ok(await h.until(held.asked));
  h.switchUser();
  held.release();
  await reply;
  assert.equal(h.P.arrivalOn(), true);
  assert.equal(h.P.ringOn(), true);
});

test('regression R1-8: a card scrolled back after rev changed while it was away is read again, and its finished ring goes', async t => {
  const server = fakeServer({ next: 0.02 });
  server.progress.set(hex(1), { mode: 'pct', pct: 99 });
  const { h } = await grid(t, 2, { server });
  const [a, b] = h.cards();
  assert.ok(await h.until(() => h.ring(a)?.textContent === '99%'));
  // A leaves the observer margin; B stays in view and keeps rev followed.
  h.io.intersect([a], false);
  // The import finishes: rev moves, only B (in view) is read again.
  server.progress.delete(hex(1));
  server.rev = 'r2';
  assert.ok(await h.until(() => h.server.count('progress') === 2 && h.P.lastRev() === 'r2'));
  assert.deepEqual([...h.server.of('progress')[1].options.body.ids], [hex(2)]);
  // A comes back within the cache TTL; rev stays put.
  h.io.intersect([a]);
  assert.ok(await h.until(() => !h.ring(a)), 'the 99% ring is not reused once rev changed');
  assert.ok(h.server.of('progress').some((c, i) => i >= 2 && c.options.body.ids.includes(hex(1))), 'A was read again');
  assert.equal(h.ring(b), null);
});

test('regression R2-4: card rings come back after a sign-out and sign-in without a reload', async t => {
  const server = fakeServer();
  server.progress.set(hex(1), { mode: 'pct', pct: 50 });
  const { h } = await grid(t, 1, { server });
  assert.ok(await h.until(() => h.ring(h.cards()[0])?.textContent === '50%'));
  // Sign-out: every reset handler runs (the plugin's global reset last); nobody signs in.
  h.switchUser({ signedOut: true });
  assert.equal(h.ring(h.cards()[0]), null);
  // Sign-in: the reset runs again before the incoming administrator's settings have loaded.
  h.switchUser({ loaded: false });
  h.userDataLoaded();
  const asked = h.server.count('progress');
  assert.ok(await h.until(() => h.io.observed().length === 1), 'the cards are watched again');
  h.io.intersect(h.cards());
  assert.ok(await h.until(() => h.server.count('progress') > asked), 'and read');
  assert.ok(await h.until(() => h.ring(h.cards()[0])?.textContent === '50%'), 'and ring');
});

test('regression R2-4: administrator, then a non-administrator, then an administrator: the rings come back', async t => {
  const server = fakeServer();
  server.progress.set(hex(1), { mode: 'pct', pct: 50 });
  const { h } = await grid(t, 1, { server });
  assert.ok(await h.until(() => !!h.ring(h.cards()[0])));
  h.state.admin = false;
  h.switchUser();
  const asked = h.server.calls.length;
  h.io.intersect(h.cards());
  await h.sleep(30);
  assert.equal(h.server.calls.length, asked, 'nothing read for the non-administrator');
  assert.equal(h.ring(h.cards()[0]), null);
  h.state.admin = true;
  h.switchUser();
  assert.ok(await h.until(() => h.io.observed().length === 1));
  h.io.intersect(h.cards());
  assert.ok(await h.until(() => h.ring(h.cards()[0])?.textContent === '50%'));
});

test('regression R2-4: a page loaded for a non-administrator starts every surface once an administrator signs in', async t => {
  const server = fakeServer();
  server.progress.set(hex(1), { mode: 'pct', pct: 50 });
  const h = setupProgress(t, { html: page(cardHtml(hex(1))), admin: false, server });
  await h.sleep(20);
  assert.equal(h.io.observed().length, 0);
  h.state.admin = true;
  h.switchUser();
  assert.ok(await h.until(() => h.io.observed().length === 1));
  h.io.intersect(h.cards());
  assert.ok(await h.until(() => h.ring(h.cards()[0])?.textContent === '50%'));
  assert.ok(h.document.getElementById('je-arr-progress-styles'), 'the ring\'s styles are injected');
});

test('regression R2-15: the rev poller survives a poll that finds no card in view while the cards are re-observed', async t => {
  const server = fakeServer({ next: 0.05 });
  server.progress.set(hex(1), { mode: 'pct', pct: 40 });
  const { h } = await grid(t, 1, { server });
  assert.ok(await h.until(() => h.ring(h.cards()[0])?.textContent === '40%'));
  assert.ok(await h.until(() => h.server.count('rev') >= 1), 'rev followed');
  // A same-page navigation: the cards are observed afresh and none is in view until the observer answers.
  h.navigate('#/movies?topParentId=x&sort=name');
  assert.ok(await h.until(() => h.io.observed().length === 1));
  const before = h.server.count('rev');
  // The poll comes due in the gap.
  await h.sleep(120);
  // The cards come back in view; their answers are still fresh (same rev, within the TTL).
  h.io.intersect(h.cards());
  server.progress.set(hex(1), { mode: 'pct', pct: 60 });
  server.rev = 'r2';
  assert.ok(await h.until(() => h.ring(h.cards()[0])?.textContent === '60%', 1000), 'the grab elsewhere still shows');
  const after = h.server.count('rev');
  assert.ok(after > before, 'rev is asked again');
  assert.ok(await h.until(() => h.server.count('rev') > after, 500), 'and keeps being asked');
});

test('regression R3-6: the first rev of a sign-in is not taken from a newer answer when an older one lands after it', async t => {
  const server = fakeServer({ next: 0.02 });
  const [m, n] = [hex(1), hex(2)];
  server.progress.set(m, { mode: 'almost' });
  const h = setupProgress(t, { html: page(cardHtml(m) + cardHtml(n)), server });
  assert.ok(await h.until(() => h.io.observed().length === 2));
  h.switchUser();
  assert.ok(await h.until(() => h.io.observed().length === 2), 'watched again for the new sign-in');
  // M's batch is read at r1 (M almost ready) and held in transit.
  const held = holdNext(server, 'progress');
  h.io.intersect([h.cards()[0]]);
  assert.ok(await h.until(held.asked));
  // The import finishes: rev moves to r2, and N's small batch, read at r2, lands first.
  server.progress.delete(m);
  server.rev = 'r2';
  h.io.intersect([h.cards()[1]]);
  assert.ok(await h.until(() => h.server.count('progress') === 2 && h.P.lastRev() === 'r2'));
  const asked = h.server.count('progress');
  held.release();
  assert.ok(await h.until(() => !!h.ring(h.cards()[0])), 'M\'s older answer is painted');
  // The server stays at r2 from here on.
  assert.ok(await h.until(() => !h.ring(h.cards()[0]), 500), 'M is read again and its stale ring goes');
  assert.ok(h.server.count('progress') > asked, 'a re-read was made');
});

test('regression R3-6: an idle details read made at an older rev, landing after a card set the first rev, is read again', async t => {
  const server = fakeServer({ next: 0.02 });
  const id = '9dbfb432fc735d2d804ec29ba1bc8d7b';
  server.items.set(id, () => ({ kind: 'movie', key: 'movie:tmdb:1', parentId: null, ready: false, versions: 0, fp: null, readyEpisodes: null, next: null }));
  const html = detailsHtml('Movie', id).replace(/<\/div>$/, `${cardHtml(hex(1))}</div>`);
  const held = holdNext(server, 'item');
  const h = setupProgress(t, { html, hash: `#/details?id=${id}&serverId=${SERVER_ID}&context=movies`, server });
  assert.ok(await h.until(held.asked), 'the page\'s first read (r1, idle) is in transit');
  server.progress.set(id, { mode: 'busy' });
  server.rev = 'r2';
  assert.ok(await h.until(() => h.io.observed().length === 1));
  h.io.intersect(h.cards());
  assert.ok(await h.until(() => h.P.lastRev() === 'r2'), 'the card\'s read set the first rev');
  held.release();
  assert.ok(await h.until(() => h.server.count('item') >= 2, 500), 'the page reads its item again');
  assert.ok(await h.until(() => h.document.querySelectorAll('.detailImageContainer .je-arr-art-busy').length === 2), 'and shows the download');
});

test('regression R4-5: a card read queued behind later ones, answered at a newer rev, does not hide that change from rev', async t => {
  const server = fakeServer({ next: 0.02 });
  const [m, n] = [hex(1), hex(2)];
  server.progress.set(n, { mode: 'almost' });
  const h = setupProgress(t, { html: page(cardHtml(m) + cardHtml(n)), server });
  assert.ok(await h.until(() => h.io.observed().length === 2));
  // M's batch is made first but waits in api-client's low lane (demoted on a navigation): the server has not read it.
  const queued = queueNext(server, 'progress');
  h.io.intersect([h.cards()[0]]);
  assert.ok(await h.until(queued.asked));
  // N's batch, made later, goes out at once and answers r1: N is almost ready; rev is followed at r1.
  h.io.intersect([h.cards()[1]]);
  assert.ok(await h.until(() => h.ring(h.cards()[1])?.classList.contains('je-arr-art-almost')));
  assert.ok(await h.until(() => h.server.count('rev') >= 1 && h.P.lastRev() === 'r1'));
  // N's import finishes: the server moves to r2 and stays there. Then M's queued batch reaches it and answers r2.
  server.progress.delete(n);
  server.rev = 'r2';
  const asked = h.server.count('progress');
  queued.release();
  assert.ok(await h.until(() => h.server.count('progress') > asked), 'M\'s batch is answered');
  assert.ok(await h.until(() => !h.ring(h.cards()[1]), 500), 'rev\'s change reaches N: it is read again and its ring goes');
  assert.ok(h.server.of('progress').some((c, i) => i > asked && c.options.body.ids.includes(n)), 'N was read again');
});

test('regression R4-5: at boot, a page read answered at r1 is not superseded by an earlier-made card read answered later at r2', async t => {
  const server = fakeServer({ next: 0.02 });
  const id = '9dbfb432fc735d2d804ec29ba1bc8d7b';
  server.items.set(id, () => ({ kind: 'movie', key: 'movie:tmdb:1', parentId: null, ready: false, versions: 0, fp: null, readyEpisodes: null, next: null }));
  const h = setupProgress(t, { html: detailsHtml('Movie', id), hash: `#/details?id=${id}&serverId=${SERVER_ID}&context=movies`, server, start: false });
  // A card batch is made first and waits in the low lane; the page's R3, made after it, is served first at r1 (idle).
  const queued = queueNext(server, 'progress');
  const card = h.P.fetchProgress([hex(1)]);
  assert.ok(await h.until(queued.asked));
  h.JE.initializeArrProgress();
  assert.ok(await h.until(() => h.server.count('item') === 1 && h.P.lastRev() === 'r1'), 'the page read set the first rev');
  // A grab starts: the server moves to r2. The queued card batch then reaches it and answers r2.
  server.progress.set(id, { mode: 'busy' });
  server.rev = 'r2';
  queued.release();
  assert.equal((await card).data.rev, 'r2');
  assert.ok(await h.until(() => h.server.count('item') >= 2, 500), 'the page reads its item again');
  assert.ok(await h.until(() => h.document.querySelectorAll('.detailImageContainer .je-arr-art-busy').length === 2), 'and shows the download');
});
