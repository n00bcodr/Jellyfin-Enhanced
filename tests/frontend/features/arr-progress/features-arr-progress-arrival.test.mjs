// Arrival pickup on an open details page, and the details poster's ring (administrators only), against the
// frozen contract's outcome table: the page reads its item (R3) every `next`; an unchanged read is steady; a
// movie or episode that became ready, gained a version or had its file replaced gets one same-id redraw of
// Jellyfin's own page; a season or series gets ONE redraw per view visit; a gone item moves to the successor
// the arrival route (R4) names, once the viewer can open it; unavailable reads are retried and never treated
// as gone; "disabled" stops everything. Never while the viewer is busy; dropped on navigation or user change.
// Ported from #939's features-arr-arrival cases.
import test from 'node:test';
import assert from 'node:assert/strict';
import { liveFixture } from '../../helpers/live.mjs';
import { SERVER_ID, cardHtml, detailsHtml, posterHtml, fakeServer, hex, holdNext, httpError, setupProgress } from '../../helpers/arr-progress.mjs';

const OLD = '9dbfb432fc735d2d804ec29ba1bc8d7b';
const NEW = '11864b571daf8f01b9b76a0a24db20e8';
const SEASON = 'e699ee5ee84ca95d39a9d80fbde44392';
const SERIES = '9a6d71cc6ad01dba7ebb73a2b3593501';
const PARENT = SERIES;
const EP_KEY = 'tv:tvdb:75932:s1:e3';
const MOVIE_KEY = 'movie:tmdb:45745';
const FOLDER = '5aa1b0b5a4a54d6b9f1d2c3b4a5f6e7d';

const episode = (ready, extra = {}) => ({ kind: 'episode', key: EP_KEY, parentId: PARENT, ready, versions: ready ? 1 : 0, fp: ready ? 'f1' : 'f0', readyEpisodes: null, next: null, ...extra });
const movie = (versions, extra = {}) => ({ kind: 'movie', key: MOVIE_KEY, parentId: FOLDER, ready: versions > 0, versions, fp: `v${versions}`, readyEpisodes: null, next: null, ...extra });
const season = (readyEpisodes, extra = {}) => ({ kind: 'season', key: 'tv:tvdb:75932:s1', parentId: SERIES, ready: true, versions: 0, fp: 'x', readyEpisodes, next: null, ...extra });

/** A details page for `id` with the server answering `body` (a function of the read count, or a fixed body). */
function details(t, { id = OLD, type = 'Episode', body, server = fakeServer(), context = 'tvshows', ...rest } = {}) {
  if (body) {
    let reads = 0;
    server.items.set(id, () => (typeof body === 'function' ? body(++reads, server) : body));
  }
  return setupProgress(t, { html: detailsHtml(type, id), hash: `#/details?id=${id}&serverId=${SERVER_ID}&context=${context}`, server, ...rest });
}

/** Jellyfin's open dialog over the page; returns a function that closes it. */
function openDialog(h) {
  const box = h.document.createElement('div');
  box.className = 'dialogContainer';
  box.innerHTML = '<div class="dialog opened"></div>';
  h.document.body.appendChild(box);
  return () => box.remove();
}

const posters = h => [...h.document.querySelectorAll('.detailImageContainer .cardImageContainer > .je-arr-art')];

test('the poster ring: both posters, updated in place every `next`, gone once ready', async t => {
  const server = fakeServer();
  server.progress.set(OLD, { mode: 'pct', pct: 11 });
  const h = details(t, { server, body: (n, s) => episode(false, { next: s.progress.has(OLD) ? 0.02 : null }) });
  await h.D.update(false);
  assert.deepEqual(posters(h).map(a => a.textContent), ['11%', '11%'], 'desktop/TV and phone posters');
  assert.ok(posters(h).every(a => a.dataset.jeArrSurface === 'details'));
  const first = posters(h)[0];
  server.progress.set(OLD, { mode: 'pct', pct: 50 });
  assert.ok(await h.until(() => posters(h)[0]?.textContent === '50%'), 'read again at `next`');
  assert.equal(posters(h)[0], first, 'the same ring, updated in place');
  assert.equal(h.document.querySelectorAll('.je-arr-art').length, 2, 'one per poster, never piled up');
  server.progress.set(OLD, { mode: 'almost' });
  assert.ok(await h.until(() => posters(h)[0]?.classList.contains('je-arr-art-almost')));
  server.progress.delete(OLD);
  assert.ok(await h.until(() => posters(h).length === 0), 'ready: nothing on the poster');
});

test('steady: an unchanged read follows `next` and never redraws; idle (`next` null) follows rev', async t => {
  const server = fakeServer({ next: 0.02 });
  let next = 0.01;
  const h = details(t, { server, body: () => episode(true, { next }) });
  await h.D.update(false);
  assert.ok(await h.until(() => h.server.count('item') >= 4), 'polled per `next`');
  next = null;
  const reads = h.server.count('item');
  await h.sleep(40);
  assert.ok(h.server.count('item') <= reads + 1, 'nothing in flight: no item polling');
  assert.ok(await h.until(() => h.server.count('rev') >= 1), 'rev followed instead');
  server.rev = 'r2';
  assert.ok(await h.until(() => h.server.count('item') > reads + 1), 'a rev change reads the page again');
  assert.equal(h.host.shows.length, 0, 'never redrawn');
});

test('arrived-same: the episode becoming ready redraws Jellyfin\'s own page once, keeping scroll, and JE replays its handlers', async t => {
  const h = details(t, { body: n => episode(n > 1) });
  await h.D.update(false);
  const scroller = h.document.documentElement;
  scroller.scrollTop = 400;
  h.view.addEventListener('viewshow', () => { scroller.scrollTop = 0; });
  await h.D.update(true);
  assert.ok(await h.until(() => h.host.shows.length === 1));
  assert.equal(h.host.hides.length, 1, 'the host releases what its last show subscribed first');
  assert.equal(h.host.shows[0].detail.isRestored, false, 'a fresh show: Jellyfin reads its item again');
  assert.equal(h.host.shows[0].bubbles, false, 'only the page hears it');
  assert.equal(h.host.bubbled, 0);
  assert.ok(h.itemReads.some(r => r.id === OLD && r.options.forceRefresh), 'JE\'s item cache is refreshed for the page');
  assert.ok(await h.until(() => h.replays.length === 1), 'the view handlers run again on the redrawn page');
  assert.equal(scroller.scrollTop, 400, 'the viewer stays where they were');
  for (let i = 0; i < 3; i++) await h.D.update(true);
  await h.sleep(30);
  assert.equal(h.host.shows.length, 1, 'once per change');
  assert.equal(h.id(), OLD, 'the same item: no move');
});

test('arrived-same: a same-path replacement (fp changes, one version) redraws once', async t => {
  let fp = 'a';
  const h = details(t, { type: 'Movie', context: 'movies', body: () => movie(1, { fp }) });
  await h.D.update(false);
  await h.D.update(true);
  await h.sleep(20);
  assert.equal(h.host.shows.length, 0, 'the same file read again: nothing');
  fp = 'b';
  await h.D.update(true);
  assert.ok(await h.until(() => h.host.shows.length === 1));
  await h.D.update(true);
  await h.sleep(20);
  assert.equal(h.host.shows.length, 1);
});

test('version move: a version Jellyfin adds redraws once and counts only once the version picker lists it; fewer never redraw', async t => {
  let versions = 1;
  const source = i => String(i).repeat(32);
  // JE's own read of the item after the redraw: the versions Jellyfin's picker must list.
  const items = { get [OLD]() { return { Id: OLD, MediaSources: Array.from({ length: versions }, (_, i) => ({ Id: source(i) })) }; } };
  const h = details(t, { type: 'Movie', context: 'movies', items, body: () => movie(versions) });
  const picker = n => {
    h.view.querySelector('select.selectSource')?.remove();
    const select = h.document.createElement('select');
    select.className = 'selectSource';
    select.innerHTML = Array.from({ length: n }, (_, i) => `<option value="${source(i)}">v${i}</option>`).join('');
    h.view.querySelector('.detailSection').appendChild(select);
  };
  await h.D.update(false);
  versions = 2;
  // Jellyfin's redraw draws the picker with both versions.
  h.view.addEventListener('viewshow', () => picker(versions));
  await h.D.update(true);
  assert.ok(await h.until(() => h.host.shows.length === 1));
  assert.ok(await h.until(() => h.A.state()?.base?.versions === 2), 'counted drawn once the picker shows it');
  await h.D.update(true);
  await h.sleep(20);
  assert.equal(h.host.shows.length, 1);
  versions = 1;
  await h.D.update(true);
  await h.sleep(20);
  assert.equal(h.host.shows.length, 1, 'a version going away is no arrival');
  assert.equal(h.id(), OLD, 'the page never moves for a version');
});

test('version move: a redraw the picker does not reflect is tried again a bounded number of times', async t => {
  let versions = 1;
  const h = details(t, { type: 'Movie', context: 'movies', body: () => movie(versions) });
  h.view.querySelector('.detailSection').innerHTML = '<select class="selectSource"><option value="a">a</option></select>';
  await h.D.update(false);
  versions = 2;
  await h.D.update(true);
  assert.ok(await h.until(() => h.host.shows.length === 3, 2000), 'tried three times');
  for (let i = 0; i < 3; i++) await h.D.update(true);
  await h.sleep(40);
  assert.equal(h.host.shows.length, 3, 'then left alone until a newer change');
});

test('gone → successor: the arrival route names the new item, which opens in the same history entry once the viewer can open it', async t => {
  const server = fakeServer();
  server.arrival.set(OLD, NEW);
  const gets = [];
  const h = details(t, { server, body: n => (n === 1 ? episode(false) : httpError(404, 'gone')), apiClient: { getItem: async (user, id) => { gets.push(id); return { Id: id }; } } });
  await h.D.update(false);
  const length = h.window.history.length;
  await h.D.update(true);
  assert.ok(await h.until(() => h.id() === NEW));
  const [arrival] = h.server.of('arrival');
  assert.equal(arrival.path, `/arr/progress/arrival?itemId=${OLD}&parentId=${PARENT}&key=${encodeURIComponent(EP_KEY)}`, 'old id, parent and key from the last good read');
  assert.equal(h.window.location.hash, `#/details?id=${NEW}&serverId=${SERVER_ID}&context=tvshows`, 'server and context kept');
  assert.equal(h.window.history.length, length, 'no new history entry');
  assert.deepEqual(gets, [NEW], 'the destination is read as the viewer right before');
  assert.equal(h.host.shows.length, 0, 'moved, not redrawn');
});

test('gone → successor for a movie whose file became a version of another item (12.x grouping)', async t => {
  const server = fakeServer();
  server.arrival.set(OLD, NEW);
  const h = details(t, { server, type: 'Movie', context: 'movies', body: n => (n === 1 ? movie(1) : httpError(404, 'gone')) });
  await h.D.update(false);
  await h.D.update(true);
  assert.ok(await h.until(() => h.id() === NEW));
  assert.match(h.server.of('arrival')[0].path, new RegExp(`parentId=${FOLDER}&key=${encodeURIComponent(MOVIE_KEY)}`));
});

test('gone → null: the page looks again a few times, then stops quietly where it is', async t => {
  const h = details(t, { body: n => (n === 1 ? episode(false) : httpError(404, 'gone')) });
  await h.D.update(false);
  await h.D.update(true);
  assert.ok(await h.until(() => h.server.count('arrival') === 3), 'asked once, then once per pause');
  await h.sleep(60);
  assert.equal(h.server.count('arrival'), 3, 'then it gives up');
  assert.equal(h.server.count('item'), 4, 'the page read, the change, one read per pause: nothing more');
  assert.equal(h.id(), OLD);
  assert.equal(h.host.shows.length, 0);
});

test('a successor the viewer can no longer open is never opened', async t => {
  const server = fakeServer();
  server.arrival.set(OLD, NEW);
  const h = details(t, { server, body: n => (n === 1 ? episode(false) : httpError(404, 'gone')), apiClient: { getItem: async () => { throw httpError(404); } } });
  await h.D.update(false);
  await h.D.update(true);
  assert.ok(await h.until(() => h.server.count('arrival') >= 1));
  await h.sleep(40);
  assert.equal(h.id(), OLD);
});

test('unavailable: 5xx, network errors and timeouts are retried at 5/15/60 s (shortened) and never treated as gone', async t => {
  const server = fakeServer();
  const answers = [episode(false), httpError(502), new Error('Failed to fetch'), Object.assign(new Error('timeout'), { name: 'AbortError' }), episode(true)];
  const h = details(t, { server, body: n => answers[Math.min(n, answers.length) - 1] });
  await h.D.update(false);
  await h.D.update(true);
  assert.ok(await h.until(() => h.server.count('item') === 5, 1500), 'asked again after each failure');
  assert.equal(h.server.count('arrival'), 0, 'never the successor route');
  assert.ok(await h.until(() => h.host.shows.length === 1), 'the next good read is acted on');
});

test('unavailable after three retries follows the last good read\'s `next`', async t => {
  const server = fakeServer();
  let failing = false;
  const h = details(t, { server, body: () => (failing ? httpError(500) : episode(false, { next: 0.05 })) });
  await h.D.update(false);
  failing = true;
  assert.ok(await h.until(() => h.server.count('item') >= 7, 2000), 'keeps asking at the last good pace');
});

test('disabled: R3 answering "disabled" stops all polling for the view and removes the rings', async t => {
  const server = fakeServer({ next: 0.02 });
  server.progress.set(OLD, { mode: 'pct', pct: 40 });
  const h = details(t, { server, body: n => (n === 1 ? episode(false, { next: 0.01 }) : httpError(404, 'disabled')) });
  await h.D.update(false);
  assert.equal(posters(h).length, 2);
  assert.ok(await h.until(() => posters(h).length === 0));
  const asked = h.server.calls.length;
  await h.sleep(60);
  assert.equal(h.server.calls.length, asked, 'nothing more is asked');
  assert.equal(h.P.active(), false);
});

test('arrived-list: a season gaining episodes gets ONE redraw per view visit; later arrivals never redraw it again', async t => {
  let ready = 1;
  const h = details(t, { id: SEASON, type: 'Season', body: () => season(ready) });
  await h.D.update(false);
  ready = 2;
  await h.D.update(true);
  assert.ok(await h.until(() => h.host.shows.length === 1));
  for (ready = 3; ready <= 6; ready++) await h.D.update(true);
  await h.sleep(40);
  assert.equal(h.host.shows.length, 1);
  assert.equal(h.A.state().base.count, 6, 'what this visit compares with advances without a redraw (what the view drew stays: R3-2)');
});

test('arrived-list: a 20 s trickle of a season pack (scaled) still makes exactly one series redraw per view', async t => {
  let ready = 0;
  const h = details(t, { id: SERIES, type: 'Series', body: () => season(ready, { kind: 'series', key: 'tv:tvdb:75932', parentId: null }) });
  Object.assign(h.A.timing, { batch: 30, batchMax: 120 });
  await h.D.update(false);
  // Six episodes, one every 20 "seconds" (20 ms), each read as it lands.
  for (let i = 0; i < 6; i++) {
    ready++;
    await h.D.update(true);
    await h.sleep(20);
  }
  await h.sleep(150);
  assert.equal(h.host.shows.length, 1, 'one redraw for the whole pack');
  assert.equal(h.replays.length, 1);
});

test('a season waits for its burst to settle before its one redraw', async t => {
  let ready = 1;
  const h = details(t, { id: SEASON, type: 'Season', body: () => season(ready) });
  Object.assign(h.A.timing, { batch: 60, batchMax: 1000 });
  await h.D.update(false);
  for (ready = 2; ready <= 4; ready++) {
    await h.D.update(true);
    await h.sleep(25);
  }
  assert.equal(h.host.shows.length, 0, 'not while it keeps changing');
  assert.ok(await h.until(() => h.host.shows.length === 1));
});

test('an open dialog, a sheet, typing, a press or playback holds the change until it ends; it is checked again right before', async t => {
  for (const kind of ['dialog', 'sheet', 'typing', 'playing', 'interaction']) {
    await t.test(kind, async st => {
      const server = fakeServer();
      server.arrival.set(OLD, NEW);
      const h = details(st, { server, body: n => (n === 1 ? episode(false) : httpError(404, 'gone')) });
      await h.D.update(false);
      let end;
      if (kind === 'dialog') end = openDialog(h);
      else if (kind === 'sheet') {
        const sheet = h.document.createElement('div');
        sheet.setAttribute('role', 'dialog');
        sheet.setAttribute('aria-modal', 'true');
        h.document.body.appendChild(sheet);
        end = () => sheet.remove();
      } else if (kind === 'typing') {
        const input = h.document.createElement('input');
        input.type = 'text';
        h.document.body.appendChild(input);
        input.focus();
        end = () => input.blur();
      } else if (kind === 'playing') {
        const bar = h.document.createElement('div');
        bar.className = 'nowPlayingBar';
        h.document.body.appendChild(bar);
        end = () => bar.classList.add('hide', 'nowPlayingBar-hidden');
      } else {
        h.window.dispatchEvent(new h.window.Event('touchstart'));
        end = () => h.window.dispatchEvent(new h.window.Event('touchend'));
      }
      assert.equal(h.A.busy(), kind === 'sheet' ? 'dialog' : kind);
      await h.D.update(true);
      await h.sleep(60);
      assert.equal(h.id(), OLD, `held while ${kind}`);
      end();
      assert.ok(await h.until(() => h.id() === NEW), `goes once the ${kind} ends`);
    });
  }
});

test('a same-id redraw is held while a dialog is open too', async t => {
  const h = details(t, { body: n => episode(n > 1) });
  await h.D.update(false);
  const close = openDialog(h);
  await h.D.update(true);
  await h.sleep(40);
  assert.equal(h.host.shows.length, 0);
  close();
  assert.ok(await h.until(() => h.host.shows.length === 1));
});

test('leaving the page or switching user while a change waits cancels it', async t => {
  const server = fakeServer();
  server.arrival.set(OLD, NEW);
  const h = details(t, { server, body: n => (n === 1 ? episode(false) : httpError(404, 'gone')) });
  await h.D.update(false);
  const close = openDialog(h);
  await h.D.update(true);
  await h.sleep(30);
  h.navigate(`#/details?id=${SERIES}&serverId=${SERVER_ID}`);
  close();
  await h.sleep(60);
  assert.equal(h.id(), SERIES, 'never sent back to the old page\'s successor');
  assert.equal(h.A.state(), null, 'the old page is forgotten');

  const u = details(t, { server, body: n => (n === 1 ? episode(false) : httpError(404, 'gone')) });
  await u.D.update(false);
  const input = u.document.createElement('input');
  u.document.body.appendChild(input);
  input.focus();
  await u.D.update(true);
  await u.sleep(30);
  u.switchUser();
  input.blur();
  await u.sleep(60);
  assert.equal(u.id(), OLD);
  assert.equal(u.A.state(), null);
});

test('a destination check that answers after the user changed or the viewer left never moves the page', async t => {
  const server = fakeServer();
  server.arrival.set(OLD, NEW);
  let release;
  const h = details(t, { server, body: n => (n === 1 ? episode(false) : httpError(404, 'gone')), apiClient: { getItem: (user, id) => new Promise(r => { release = () => r({ Id: id }); }) } });
  await h.D.update(false);
  await h.D.update(true);
  assert.ok(await h.until(() => typeof release === 'function'));
  h.switchUser();
  release();
  await h.sleep(40);
  assert.equal(h.id(), OLD);
});

test('a read that answers after the viewer left is dropped', async t => {
  const server = fakeServer();
  let release;
  server.items.set(OLD, () => new Promise(r => { release = () => r(episode(true)); }));
  const plugin = server.plugin;
  server.plugin = async (path, options) => {
    if (path.startsWith('/arr/progress/item/')) {
      server.calls.push({ route: 'item', path, options });
      return new Promise(r => { release = () => r({ id: OLD, rev: 'r1', progress: { mode: 'pct', pct: 5 }, ...episode(false) }); });
    }
    return plugin(path, options);
  };
  const h = details(t, { server });
  const pending = h.D.update(false);
  assert.ok(await h.until(() => typeof release === 'function'));
  h.navigate('#/home');
  release();
  await pending;
  assert.equal(posters(h).length, 0, 'nothing painted on a page the viewer left');
  assert.equal(h.A.state(), null);
});

test('Jellyfin\'s LibraryChanged message for the page\'s item or its parents reads it again', async t => {
  const handlers = [];
  const h = details(t, {
    body: () => episode(false),
    items: { [OLD]: { Id: OLD, Type: 'Episode', SeriesId: SERIES, SeasonId: SEASON } },
    apiClient: { subscribe: (types, fn) => { handlers.push([types, fn]); return () => {}; } },
  });
  await h.D.update(false);
  assert.ok(await h.until(() => handlers.length === 1));
  assert.deepEqual([...handlers[0][0]], ['LibraryChanged']);
  const reads = h.server.count('item');
  handlers[0][1]({ MessageType: 'LibraryChanged', Data: { ItemsAdded: ['ffffffffffffffffffffffffffffffff'] } });
  await h.sleep(20);
  assert.equal(h.server.count('item'), reads, 'an unrelated item: nothing');
  handlers[0][1]({ MessageType: 'LibraryChanged', Data: { FoldersAddedTo: [SEASON] } });
  handlers[0][1]({ MessageType: 'LibraryChanged', Data: { ItemsUpdated: [OLD] } });
  assert.ok(await h.until(() => h.server.count('item') === reads + 1), 'one read for messages close together');

  // This tree runs on Jellyfin 12 only: a client without `subscribe` (10.11's, whose `message` event upstream also
  // hears) is followed through rev alone, and nothing is hooked into it.
  const callbacks = {};
  const old = details(t, { body: () => episode(false), apiClient: { _callbacks: callbacks } });
  await old.D.update(false);
  assert.ok(old.A.state(), 'the page is followed');
  assert.deepEqual(Object.keys(callbacks), []);
});

test('an item-menu write for the page\'s item reads it again at once', async t => {
  const h = details(t, { body: () => episode(false) });
  await h.D.update(false);
  const reads = h.server.count('item');
  h.document.dispatchEvent(new h.window.CustomEvent('je-arr-touched', { detail: { itemId: OLD } }));
  assert.ok(await h.until(() => h.server.count('item') === reads + 1));
});

test('regression pf1-F2: an item-menu write on a details page also hurries rev, so a new download shows within seconds', async t => {
  const h = details(t, { body: () => episode(true) });
  await h.D.update(false);
  await h.sleep(30);
  const idle = h.server.count('rev');
  h.document.dispatchEvent(new h.window.CustomEvent('je-arr-touched', { detail: { itemId: OLD } }));
  assert.ok(await h.until(() => h.server.count('rev') >= idle + 3), 'rev asked repeatedly although next is 30 s');
});

test('back on a page whose item was deleted meanwhile, it still finds its successor by the key it read before', async t => {
  const server = fakeServer();
  server.arrival.set(OLD, NEW);
  let deleted = false;
  server.items.set(SERIES, season(4, { kind: 'series' }));
  server.items.set(OLD, () => (deleted ? httpError(404, 'gone') : episode(false)));
  const h = setupProgress(t, { server, html: detailsHtml('Episode', OLD), hash: `#/details?id=${OLD}&serverId=${SERVER_ID}` });
  await h.D.update(false);
  h.navigate(`#/details?id=${SERIES}&serverId=${SERVER_ID}`);
  await h.D.update(false);
  deleted = true;
  h.navigate(`#/details?id=${OLD}&serverId=${SERVER_ID}`);
  await h.D.update(false);
  assert.ok(await h.until(() => h.id() === NEW));
});

test('with arrival off on the server, the ring still runs but the page never redraws or moves', async t => {
  const server = fakeServer();
  server.progress.set(OLD, { mode: 'busy' });
  server.arrival.set(OLD, NEW);
  const h = details(t, { server, config: { ArrArrivalActive: false }, body: n => (n === 1 ? episode(false) : n === 2 ? episode(true) : httpError(404, 'gone')) });
  await h.D.update(false);
  assert.equal(posters(h).length, 2);
  await h.D.update(true);
  await h.D.update(true);
  await h.sleep(40);
  assert.equal(h.host.shows.length, 0);
  assert.equal(h.server.count('arrival'), 0);
  assert.equal(h.id(), OLD);
});

test('a non-administrator gets nothing: no reads, no styles, no listeners', async t => {
  const h = details(t, { admin: false, body: () => episode(false) });
  await h.D.update(false);
  await h.sleep(20);
  assert.deepEqual(h.server.calls, []);
  assert.equal(h.document.getElementById('je-arr-progress-styles'), null);
  assert.equal(h.navigations.length, 1, 'only arrival.js\'s own module-level navigation hook');
});

test('regression R1-9: an idle read still in transit when the card poller sees rev move is followed by another read', async t => {
  const server = fakeServer({ next: 0.02 });
  server.items.set(OLD, () => movie(1, { next: null }));
  // A card on the same page keeps rev followed while the details read is out.
  const html = detailsHtml('Movie', OLD).replace(/<\/div>$/, `${cardHtml(hex(1))}</div>`);
  const h = setupProgress(t, { html, hash: `#/details?id=${OLD}&serverId=${SERVER_ID}&context=movies`, server });
  await h.D.update(false);
  assert.ok(await h.until(() => h.io.observed().length === 1));
  h.io.intersect(h.cards());
  assert.ok(await h.until(() => h.server.count('progress') === 1 && h.server.count('rev') >= 1));
  // The page reads again (an item-menu write); that answer, made at r1 and idle, is held in transit.
  const held = holdNext(server, 'item');
  h.document.dispatchEvent(new h.window.CustomEvent('je-arr-touched', { detail: { itemId: OLD } }));
  assert.ok(await h.until(held.asked));
  // Meanwhile a grab elsewhere (paused in the client: no library message) moves rev, and the card poller sees it.
  server.progress.set(OLD, { mode: 'busy' });
  server.rev = 'r2';
  assert.ok(await h.until(() => h.P.lastRev() === 'r2'));
  const reads = h.server.count('item');
  held.release();
  // rev holds at r2 from here on.
  assert.ok(await h.until(() => h.server.count('item') > reads), 'the page reads its item again');
  assert.ok(await h.until(() => posters(h).length === 2 && posters(h).every(a => a.classList.contains('je-arr-art-busy'))), 'and shows the download');
});

test('regression R2-4: a details page loaded for a non-administrator is followed once an administrator signs in', async t => {
  const server = fakeServer();
  server.progress.set(OLD, { mode: 'pct', pct: 30 });
  const h = details(t, { server, admin: false, body: () => episode(false) });
  await h.sleep(20);
  assert.deepEqual(h.server.calls, []);
  h.state.admin = true;
  h.switchUser();
  assert.ok(await h.until(() => posters(h).length === 2 && posters(h)[0].textContent === '30%'), 'the poster rings without a reload');
});

test('regression R2-17: the details poster is not a library card, so a cached card answer never repaints it after a redraw', async t => {
  const server = fakeServer();
  server.progress.set(OLD, { mode: 'almost' });
  const h = details(t, { server, type: 'Movie', context: 'movies', body: () => movie(server.progress.has(OLD) ? 0 : 1) });
  await h.D.update(false);
  assert.ok(await h.until(() => posters(h).length === 2 && posters(h).every(a => a.classList.contains('je-arr-art-almost'))));
  // The cards surface has had its look at the page; the poster is in view.
  await h.sleep(20);
  const poster = () => h.document.querySelector('.detailImageContainer .card');
  h.io.intersect([poster()]);
  await h.sleep(20);
  // The import lands: R3 says ready before R2 has seen rev move.
  server.progress.delete(OLD);
  await h.D.update(true);
  assert.ok(await h.until(() => posters(h).length === 0), 'the page drops its ring');
  // Jellyfin redraws its poster in place; the cards surface hears the mutation and the observer.
  const box = h.document.querySelector('.detailImageContainer');
  box.innerHTML = posterHtml(OLD, 'Movie');
  h.bodyMutations.forEach(fn => fn([{ target: box, addedNodes: [poster()] }]));
  await h.sleep(10);
  h.io.intersect([poster()]);
  await h.sleep(10);
  assert.equal(posters(h).length, 0, 'no stale ring on the redrawn poster');
  assert.ok(!h.io.observed().includes(poster()), 'the poster is the details surface\'s alone');
});

test('a poster box not drawn yet is left unpositioned (a theme places the poster itself), and rings once its card is there', async t => {
  const server = fakeServer();
  server.progress.set(SERIES, { mode: 'almost' });
  const h = details(t, { server, id: SERIES, type: 'Series', body: () => season(2, { kind: 'series', key: 'tv:tvdb:75932', parentId: null, next: 30 }) });
  const boxes = [...h.document.querySelectorAll('.detailImageContainer')];
  boxes.forEach(box => { box.innerHTML = ''; });
  await h.D.update(false);
  await h.sleep(20);
  assert.deepEqual(boxes.map(box => [box.style.position, box.children.length]), [['', 0], ['', 0]]);
  boxes.forEach(box => { box.innerHTML = posterHtml(SERIES, 'Series'); });
  assert.ok(await h.until(() => posters(h).length === 2, 200), 'both posters ring');
  assert.deepEqual(boxes.map(box => box.style.position), ['', '']);
});

test('regression R2-8: the details page stops reading its item while the tab is hidden and reads it once when shown again', async t => {
  const server = fakeServer();
  server.progress.set(OLD, { mode: 'pct', pct: 10 });
  let next = 0.02;
  const h = details(t, { server, body: () => episode(false, { next }) });
  const hide = hidden => {
    Object.defineProperty(h.document, 'hidden', { configurable: true, get: () => hidden });
    h.document.dispatchEvent(new h.window.Event('visibilitychange'));
  };
  await h.D.update(false);
  assert.ok(await h.until(() => h.server.count('item') >= 3), 'polled every `next` while shown');
  hide(true);
  // A read already out when the tab was hidden may still land.
  await h.sleep(30);
  const asked = h.server.count('item');
  await h.sleep(200);
  assert.equal(h.server.count('item'), asked, 'no reads while hidden');
  next = 5;
  hide(false);
  assert.ok(await h.until(() => h.server.count('item') === asked + 1, 50), 'one read as soon as it is shown');
  await h.sleep(60);
  assert.equal(h.server.count('item'), asked + 1, 'then at the answer\'s pace');
  assert.equal(posters(h)[0]?.textContent, '10%');
});

test('regression R2-15: a page looking for its gone item keeps rev followed after a change it read on', async t => {
  const server = fakeServer({ revNext: 0.005 });
  const h = details(t, { server, body: n => (n === 1 ? episode(false) : httpError(404, 'gone')) });
  Object.assign(h.A.timing, { lost: [400, 400] });
  await h.D.update(false);
  await h.D.update(true);
  assert.ok(await h.until(() => h.server.count('arrival') === 1));
  h.P.kickRev(0);
  assert.ok(await h.until(() => h.server.count('rev') >= 2), 'rev followed while the page looks');
  // rev moves: the page reads its item again (gone again) while that poll is answered.
  server.rev = 'r2';
  assert.ok(await h.until(() => h.server.count('arrival') === 2));
  const asked = h.server.count('rev');
  assert.ok(await h.until(() => h.server.count('rev') >= asked + 2, 200), 'and rev is still followed after it');
});

test('regression R2-16: unrelated rev changes never use up a gone page\'s look-ups, and the LibraryChanged adding its successor still moves it', async t => {
  const server = fakeServer({ revNext: 0.005 });
  const handlers = [];
  const h = details(t, {
    server,
    body: n => (n === 1 ? episode(false) : httpError(404, 'gone')),
    items: { [OLD]: { Id: OLD, Type: 'Episode', SeriesId: SERIES, SeasonId: SEASON } },
    apiClient: { subscribe: (types, fn) => { handlers.push(fn); return () => {}; } },
  });
  Object.assign(h.A.timing, { lost: [150, 150], probe: 5 });
  await h.D.update(false);
  // The episode is deleted by the import; the successor is not in Jellyfin yet.
  await h.D.update(true);
  assert.ok(await h.until(() => h.server.count('arrival') === 1));
  // Another download is running: rev is polled every few seconds and moves on most reads.
  h.P.kickRev(0);
  for (let i = 2; i <= 6; i++) {
    server.rev = `r${i}`;
    await h.sleep(15);
  }
  assert.equal(h.id(), OLD);
  assert.ok(!h.D.state()?.quiet, 'still looking: the rev changes used no look-up');
  // The page gives up after its own schedule.
  assert.ok(await h.until(() => h.D.state()?.quiet === true, 1500), 'then stops quietly');
  const asked = h.server.count('arrival');
  // Jellyfin adds the successor to the season.
  server.arrival.set(OLD, NEW);
  handlers.forEach(fn => fn({ MessageType: 'LibraryChanged', Data: { ItemsAdded: [NEW], FoldersAddedTo: [SEASON] } }));
  assert.ok(await h.until(() => h.id() === NEW), 'the page moves to the successor');
  assert.equal(h.server.count('arrival'), asked + 1, 'one look-up for the message');
});

/**
 * The viewer leaves the details view for another page and comes back with Back: jellyfin-web restores the same
 * view element as it was drawn (no new show for the host, no read of its item) and announces the view page.
 */
async function awayAndBack(h, hash, whileAway = () => {}) {
  h.view.dispatchEvent(new h.window.CustomEvent('viewbeforehide', { detail: { isRestored: false } }));
  h.view.classList.add('hide');
  h.navigate('#/home');
  await h.sleep(20);
  await whileAway();
  h.view.classList.remove('hide');
  h.window.location.hash = hash;
  for (const fn of h.views) fn();
}

test('regression R2-7: a season view restored with Back catches up once on the episodes that arrived meanwhile', async t => {
  let ready = 3;
  const h = details(t, { id: SEASON, type: 'Season', body: () => season(ready) });
  await h.D.update(false);
  await h.sleep(20);
  assert.equal(h.host.shows.length, 0);
  await awayAndBack(h, `#/details?id=${SEASON}&serverId=${SERVER_ID}&context=tvshows`, () => { ready = 4; });
  assert.ok(await h.until(() => h.host.shows.length === 1), 'one redraw of the restored view');
  assert.equal(h.host.shows[0].detail.isRestored, false);
  assert.equal(h.host.shows[0].bubbles, false);
  assert.equal(h.host.bubbled, 0);
  // Still one redraw for that visit.
  ready = 5;
  await h.D.update(true);
  await h.sleep(40);
  assert.equal(h.host.shows.length, 1);
});

test('regression R2-7: a movie view restored with Back redraws once when its file was replaced meanwhile, and not when nothing changed', async t => {
  let fp = 'a';
  const h = details(t, { type: 'Movie', context: 'movies', body: () => movie(1, { fp }) });
  const hash = `#/details?id=${OLD}&serverId=${SERVER_ID}&context=movies`;
  await h.D.update(false);
  await awayAndBack(h, hash);
  await h.sleep(40);
  assert.equal(h.host.shows.length, 0, 'unchanged: no redraw');
  await awayAndBack(h, hash, () => { fp = 'b'; });
  assert.ok(await h.until(() => h.host.shows.length === 1), 'the replaced file: one redraw');
  await h.D.update(true);
  await h.sleep(40);
  assert.equal(h.host.shows.length, 1);
});

test('regression R3-2: a season view restored with Back after its one redraw catches up on the episodes that arrived after that redraw', async t => {
  let ready = 2;
  const hash = `#/details?id=${SEASON}&serverId=${SERVER_ID}&context=tvshows`;
  const h = details(t, { id: SEASON, type: 'Season', body: () => season(ready) });
  await h.D.update(false);
  ready = 3;
  await h.D.update(true);
  assert.ok(await h.until(() => h.host.shows.length === 1), 'the visit\'s one redraw');
  // E04 lands during the same visit: no second redraw (one per visit), and the page still shows 3.
  ready = 4;
  await h.D.update(true);
  await h.sleep(40);
  assert.equal(h.host.shows.length, 1);
  // The viewer opens E01 and comes back with Back: the restored view still shows what it drew (3).
  await awayAndBack(h, hash);
  assert.ok(await h.until(() => h.host.shows.length === 2), 'the restored view redraws once for E04');
  assert.equal(h.host.shows[1].bubbles, false);
  ready = 5;
  await h.D.update(true);
  await h.sleep(40);
  assert.equal(h.host.shows.length, 2, 'still one redraw for that visit');
});

test('regression R3-14: a version picker Jellyfin empties on purpose (no PlayMediaSource, or cannot play) gets one redraw per version change', async t => {
  let versions = 1;
  const h = details(t, { type: 'Movie', context: 'movies', body: () => movie(versions) });
  Object.assign(h.A.timing, { gap: 20 });
  // jellyfin-web's renderTrackSelections hides the form and empties the picker when the play target can't pick a version.
  const emptied = () => { h.view.querySelector('.detailSection').innerHTML = '<form class="trackSelections hide"><select class="selectSource"></select></form>'; };
  emptied();
  h.view.addEventListener('viewshow', emptied);
  await h.D.update(false);
  versions = 2;
  await h.D.update(true);
  assert.ok(await h.until(() => h.host.shows.length === 1));
  await h.sleep(150);
  assert.equal(h.host.shows.length, 1, 'a picker that can never fill is nothing to wait for');
  assert.equal(h.A.state()?.base?.versions, 2, 'the change counts as drawn');
  versions = 3;
  await h.D.update(true);
  assert.ok(await h.until(() => h.host.shows.length === 2), 'the next version change redraws once');
  await h.sleep(150);
  assert.equal(h.host.shows.length, 2);
});

test('regression R3-15: a button losing focus to a held mouse press does not end the press; the window losing focus does', async t => {
  const h = details(t, { body: n => episode(n > 1) });
  await h.D.update(false);
  const button = h.view.querySelector('.btnPlay');
  button.focus();
  // The viewer presses on the overview text and drags to select it: focus leaves the button.
  const overview = h.view.querySelector('.detailSection');
  overview.dispatchEvent(new h.window.MouseEvent('pointerdown', { bubbles: true }));
  overview.dispatchEvent(new h.window.MouseEvent('mousedown', { bubbles: true }));
  button.blur();
  await h.D.update(true);
  await h.sleep(450);
  assert.equal(h.A.busy(), 'interaction', 'still pressing');
  assert.equal(h.host.shows.length, 0, 'never redrawn mid-press');
  // The window itself loses focus (another app): no mouseup will come, so the press ends.
  h.window.dispatchEvent(new h.window.FocusEvent('blur'));
  assert.ok(await h.until(() => h.host.shows.length === 1), 'redrawn once the press is over');
});

/**
 * A season page whose redraw re-renders its episode list and cast the way jellyfin-web does (innerHTML of
 * `.childrenItemsContainer` and `#castContent`): every row and card is a new node with the same data-id.
 */
function seasonWithLists(t, body) {
  const h = details(t, { id: SEASON, type: 'Season', body });
  const rows = () => ['E01', 'E02', 'E03'].map((id, i) => `<button type="button" class="listItem listItem-button" data-id="${id}" data-index="${i}"><span class="listItemBody">${id}</span></button>`).join('');
  const cast = () => ['P1', 'P2'].map(id => `<div class="card personCard" data-id="${id}"><div class="cardBox"><button type="button" class="cardImageContainer itemAction" data-action="link"></button></div></div>`).join('');
  const section = h.view.querySelector('.detailSection');
  section.innerHTML = '<div class="childrenItemsContainer itemsContainer"></div><div id="castContent" class="itemsContainer"></div>';
  const render = () => {
    section.querySelector('.childrenItemsContainer').innerHTML = rows();
    section.querySelector('#castContent').innerHTML = cast();
  };
  render();
  h.view.addEventListener('viewshow', render);
  return h;
}

test('regression R3-16: focus on a row or card Jellyfin re-renders is kept across a redraw', async t => {
  for (const kind of ['episode row', 'cast card button']) {
    await t.test(kind, async st => {
      let ready = 3;
      const h = seasonWithLists(st, () => season(ready));
      await h.D.update(false);
      const target = kind === 'episode row'
        ? h.view.querySelector('.listItem[data-id="E02"]')
        : h.view.querySelector('.card[data-id="P2"] .itemAction');
      target.focus();
      ready = 4;
      await h.D.update(true);
      assert.ok(await h.until(() => h.host.shows.length === 1));
      assert.ok(await h.until(() => h.replays.length === 1), 'settled');
      const active = h.document.activeElement;
      assert.notEqual(active, target, 'Jellyfin rendered a new node');
      if (kind === 'episode row') assert.equal(active.dataset.id, 'E02');
      else {
        assert.ok(active.classList.contains('itemAction'));
        assert.equal(active.closest('.card')?.dataset.id, 'P2');
      }
    });
  }
});

test('regression R3-16: focus the viewer moved during the redraw is never taken back', async t => {
  let ready = 3;
  const h = seasonWithLists(t, () => season(ready));
  Object.assign(h.A.timing, { settle: 40 });
  await h.D.update(false);
  h.view.querySelector('.listItem[data-id="E02"]').focus();
  ready = 4;
  await h.D.update(true);
  assert.ok(await h.until(() => h.host.shows.length === 1));
  // The viewer presses a key and moves on to E03 before the redraw settles.
  h.window.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'ArrowDown' }));
  h.view.querySelector('.listItem[data-id="E03"]').focus();
  assert.ok(await h.until(() => h.replays.length === 1), 'settled');
  assert.equal(h.document.activeElement.dataset.id, 'E03');
});

test('regression R3-16: focus Jellyfin itself moves during the redraw (its TV autofocus to Play) goes back to the viewer\'s row', async t => {
  let ready = 3;
  const h = seasonWithLists(t, () => season(ready));
  await h.D.update(false);
  h.view.querySelector('.listItem[data-id="E02"]').focus();
  // jellyfin-web's autoFocus after its children render (no key, no press from the viewer).
  h.view.addEventListener('viewshow', () => h.view.querySelector('.btnPlay').focus());
  ready = 4;
  await h.D.update(true);
  assert.ok(await h.until(() => h.replays.length === 1), 'settled');
  assert.equal(h.document.activeElement.dataset.id, 'E02');
});

test('regression L2: jellyfin-web rendering its posters after the read answered gets the ring back from that read, with no new read', async t => {
  const server = fakeServer();
  server.progress.set(SERIES, { mode: 'pct', pct: 37 });
  const h = details(t, { server, id: SERIES, type: 'Series', body: () => season(2, { kind: 'series', key: 'tv:tvdb:75932', parentId: null, next: 30 }) });
  await h.D.update(false);
  assert.equal(posters(h).length, 2);
  const reads = h.server.count('item');
  // ~0.04 s later jellyfin-web's renderImage writes each poster box (desktop/TV and phone) with innerHTML.
  const boxes = [...h.document.querySelectorAll('.detailImageContainer')];
  boxes.forEach(box => { box.innerHTML = posterHtml(SERIES, 'Series'); });
  assert.ok(await h.until(() => posters(h).length === 2, 200), 'both posters ring again');
  assert.deepEqual(posters(h).map(a => a.textContent), ['37%', '37%']);
  assert.equal(h.server.count('item'), reads, 'from the last read: nothing is asked');
  // A change in a box that keeps its ring touches nothing.
  const rings = posters(h);
  const records = [];
  const watcher = new h.window.MutationObserver(list => records.push(...list));
  watcher.observe(h.view, { childList: true, subtree: true, attributes: true, characterData: true });
  boxes[0].appendChild(h.document.createElement('span'));
  await h.sleep(10);
  watcher.disconnect();
  assert.deepEqual(records.map(r => [r.type, r.target.className, [...r.addedNodes].map(n => n.nodeName)]), [['childList', 'detailImageContainer', ['SPAN']]], 'no node churn when the ring is there: only the box\'s own change');
  assert.deepEqual(posters(h), rings);
  // Ready: the ring goes, and a later render brings no stale one back.
  server.progress.delete(SERIES);
  await h.D.update(true);
  assert.ok(await h.until(() => posters(h).length === 0));
  boxes.forEach(box => { box.innerHTML = posterHtml(SERIES, 'Series'); });
  await h.sleep(10);
  assert.equal(posters(h).length, 0);
  // Once the viewer left, nothing is painted on the old page.
  server.progress.set(SERIES, { mode: 'busy' });
  await h.D.update(true);
  assert.ok(await h.until(() => posters(h).length === 2));
  h.navigate('#/home');
  await h.sleep(10);
  boxes.forEach(box => { box.innerHTML = posterHtml(SERIES, 'Series'); });
  await h.sleep(10);
  assert.equal(posters(h).length, 0, 'the observer was disconnected');
});

test('regression R4-6: a read for the next item made while jellyfin-web still shows the outgoing view is not credited to that view', async t => {
  const server = fakeServer();
  let ready = 3;
  server.items.set(SEASON, () => season(ready));
  server.items.set(OLD, () => episode(false, { next: 30 }));
  server.progress.set(OLD, { mode: 'pct', pct: 50 });
  const hashA = `#/details?id=${SEASON}&serverId=${SERVER_ID}&context=tvshows`;
  const hashB = `#/details?id=${OLD}&serverId=${SERVER_ID}&context=tvshows`;
  const h = details(t, { id: SEASON, type: 'Season', server });
  await h.D.update(false);
  assert.equal(h.A.state()?.base?.count, 3, 'A is followed and drawn at 3');
  // The viewer opens episode B. The address changes at once; jellyfin-web builds B's view only later.
  const viewA = h.view;
  const viewB = h.document.createElement('div');
  viewB.innerHTML = detailsHtml('Episode', OLD);
  const pageB = viewB.firstElementChild;
  pageB.classList.add('hide');
  viewA.after(pageB);
  h.window.location.hash = hashB;
  await h.D.update(false);
  await h.sleep(20);
  const ringsOn = page => page.querySelectorAll('.detailImageContainer .je-arr-art').length;
  assert.equal(ringsOn(viewA), 0, 'B\'s ring is never painted on A\'s poster');
  // jellyfin-web shows B's view (viewbeforeshow, hides A, viewshow with B's own address params).
  const show = page => page.dispatchEvent(new h.window.CustomEvent('viewshow', { detail: { type: page.dataset.type, isRestored: false, params: { id: OLD, serverId: SERVER_ID } }, bubbles: true }));
  viewA.dispatchEvent(new h.window.CustomEvent('viewbeforehide', { detail: {}, bubbles: true }));
  viewA.classList.add('hide');
  pageB.classList.remove('hide');
  show(pageB);
  for (const fn of h.views) fn();
  assert.ok(await h.until(() => ringsOn(pageB) === 2), 'B\'s own poster gets its ring');
  // While the viewer is on B, A's E04 arrives. Back restores A as it was drawn.
  ready = 4;
  pageB.classList.add('hide');
  viewA.classList.remove('hide');
  h.window.location.hash = hashA;
  for (const fn of h.views) fn();
  await h.D.update(false);
  assert.ok(await h.until(() => h.host.shows.length === 1), 'the restored view catches up once (P12)');
  assert.equal(h.host.shows[0].bubbles, false);
  assert.equal(ringsOn(viewA), 0, 'no ring from B on A\'s poster');
});

test('regression R4-10: focus on a season card is kept when the redraw inserts a card before it (data-index is the card\'s position)', async t => {
  let ready = 3;
  const h = details(t, { id: SERIES, type: 'Series', body: () => season(ready, { kind: 'series', key: 'tv:tvdb:75932', parentId: null }) });
  // jellyfin-web's cardBuilder: each season card carries its item id and its position in the list.
  const seasons = () => (ready > 3 ? ['S1', 'S2', 'S3'] : ['S1', 'S3']);
  const section = h.view.querySelector('.detailSection');
  section.innerHTML = '<div class="childrenItemsContainer itemsContainer"></div>';
  const render = () => {
    section.querySelector('.childrenItemsContainer').innerHTML = seasons()
      .map((id, i) => `<button type="button" class="card itemAction" data-action="link" data-id="${id}" data-index="${i}"><div class="cardBox"></div></button>`).join('');
  };
  render();
  h.view.addEventListener('viewshow', render);
  await h.D.update(false);
  const s3 = h.view.querySelector('.card[data-id="S3"]');
  assert.equal(s3.dataset.index, '1');
  s3.focus();
  // S02E01 arrives: the series gets its one redraw, and Season 2's card now comes before Season 3's.
  ready = 4;
  await h.D.update(true);
  assert.ok(await h.until(() => h.host.shows.length === 1));
  assert.ok(await h.until(() => h.replays.length === 1), 'settled');
  const active = h.document.activeElement;
  assert.notEqual(active, s3, 'Jellyfin rendered a new node');
  assert.equal(active.dataset.id, 'S3', 'focus stays on Season 3');
  assert.equal(active.dataset.index, '2');
});

test('regression R4-11: a pointer moved over a row during the redraw (focus follows the pointer in the TV layout) keeps that focus', async t => {
  let ready = 3;
  const h = seasonWithLists(t, () => season(ready));
  Object.assign(h.A.timing, { settle: 40 });
  await h.D.update(false);
  h.view.querySelector('.listItem[data-id="E02"]').focus();
  ready = 4;
  await h.D.update(true);
  assert.ok(await h.until(() => h.host.shows.length === 1));
  // jellyfin-web's mouseManager on a TV browser with a pointer (Tizen, Xbox, PS4): hovering focuses the row.
  const e03 = h.view.querySelector('.listItem[data-id="E03"]');
  e03.dispatchEvent(new h.window.MouseEvent('pointermove', { bubbles: true }));
  e03.dispatchEvent(new h.window.MouseEvent('mouseover', { bubbles: true }));
  e03.focus();
  assert.ok(await h.until(() => h.replays.length === 1), 'settled');
  assert.equal(h.document.activeElement.dataset.id, 'E03', 'the viewer\'s pointer focus stays');
});

/**
 * Jellyfin's LibraryChanged for a renamed Sonarr upgrade of E03 on a season page: the old E03 is deleted from the
 * season and a new item with another id is added to it (the season's own id is in FoldersRemovedFrom, not in
 * ItemsRemoved).
 */
const renamedUpgrade = { ItemsRemoved: [OLD], FoldersRemovedFrom: [SEASON], ItemsAdded: [NEW], FoldersAddedTo: [SEASON], ItemsUpdated: [] };

test('regression R5-2: a season page Jellyfin removes a row from (a renamed upgrade) redraws once although its count never rises', async t => {
  const handlers = [];
  const counts = [10, 9, 10];
  const h = details(t, {
    id: SEASON, type: 'Season',
    body: n => season(counts[Math.min(n, counts.length) - 1]),
    apiClient: { subscribe: (types, fn) => { handlers.push(fn); return () => {}; } },
  });
  Object.assign(h.A.timing, { batch: 400 });
  await h.D.update(false);
  assert.ok(await h.until(() => handlers.length === 1));
  assert.equal(h.A.state().base.count, 10);
  handlers[0]({ MessageType: 'LibraryChanged', Data: renamedUpgrade });
  // The probe reads 9 (the held E03 is left out), then the next read 10 again.
  assert.ok(await h.until(() => h.server.count('item') === 2));
  await h.D.update(true);
  assert.equal(h.server.count('item'), 3);
  await h.sleep(20);
  assert.equal(h.host.shows.length, 0, 'it waits for the batch window');
  assert.ok(await h.until(() => h.host.shows.length === 1), 'one redraw of the season page');
  assert.equal(h.host.hides.length, 1);
  assert.equal(h.host.shows[0].bubbles, false);
  assert.equal(h.host.hides[0].bubbles, false);
  assert.equal(h.host.bubbled, 0);
  // P4: another removal on the same visit never redraws again, and nothing loops.
  handlers[0]({ MessageType: 'LibraryChanged', Data: renamedUpgrade });
  await h.sleep(600);
  assert.equal(h.host.shows.length, 1);
});

test('regression R5-2: a removal that names the season page itself, or another folder, plans no listed redraw', async t => {
  const handlers = [];
  const h = details(t, {
    id: SEASON, type: 'Season', body: () => season(10),
    apiClient: { subscribe: (types, fn) => { handlers.push(fn); return () => {}; } },
  });
  await h.D.update(false);
  assert.ok(await h.until(() => handlers.length === 1));
  handlers[0]({ MessageType: 'LibraryChanged', Data: { ItemsRemoved: [OLD], FoldersRemovedFrom: [FOLDER], FoldersAddedTo: [SEASON] } });
  await h.sleep(60);
  assert.equal(h.host.shows.length, 0, 'a row removed from another folder');
  handlers[0]({ MessageType: 'LibraryChanged', Data: { ItemsRemoved: [SEASON], FoldersRemovedFrom: [SEASON] } });
  await h.sleep(60);
  assert.equal(h.host.shows.length, 0, 'the page itself removed: the gone path, not a redraw');
});

test('regression R5-2: a season view restored with Back redraws once when a row was removed from it while away, and not otherwise', async t => {
  const handlers = [];
  const hash = `#/details?id=${SEASON}&serverId=${SERVER_ID}&context=tvshows`;
  const h = details(t, {
    id: SEASON, type: 'Season', body: () => season(10),
    apiClient: { subscribe: (types, fn) => { handlers.push(fn); return () => {}; } },
  });
  await h.D.update(false);
  assert.ok(await h.until(() => handlers.length === 1));
  await awayAndBack(h, hash);
  await h.sleep(60);
  assert.equal(h.host.shows.length, 0, 'nothing removed meanwhile: no redraw');
  await awayAndBack(h, hash, () => handlers[0]({ MessageType: 'LibraryChanged', Data: renamedUpgrade }));
  assert.ok(await h.until(() => h.host.shows.length === 1), 'the restored view redraws once');
  assert.equal(h.host.shows[0].bubbles, false);
  await h.sleep(60);
  assert.equal(h.host.shows.length, 1);
  // Drawn after the removal: coming back again does not redraw for it a second time.
  await awayAndBack(h, hash);
  await h.sleep(60);
  assert.equal(h.host.shows.length, 1);
});

test('regression R5-4: a details page of a kind JE does not track (empty 200 read) stops quietly: no rev polling, no successor, no ring', async t => {
  const untracked = { kind: null, key: null, parentId: null, ready: false, versions: 0, readyEpisodes: null, progress: null, next: null };
  const h = details(t, { type: 'BoxSet', context: 'movies', body: untracked });
  await h.D.update(false);
  await h.sleep(80);
  assert.equal(h.server.count('item'), 1, 'one read of the page');
  assert.equal(h.server.count('rev'), 0, 'no rev polling (each rev read keeps the arr queue cadence fast)');
  assert.equal(h.server.count('arrival'), 0, 'never the successor route');
  assert.equal(posters(h).length, 0, 'no ring on the poster');
  assert.equal(h.host.shows.length, 0, 'no redraw');
  h.server.rev = 'r2';
  await h.D.update(false);
  await h.sleep(40);
  assert.equal(h.server.count('item'), 1, 'not read again on its own');
});

test('an open details page follows the switches: the poster ring goes and comes with the ring, and the page is not read while both are off', async t => {
  const live = liveFixture(), server = fakeServer({ next: 0.02 });
  server.progress.set(OLD, { mode: 'pct', pct: 40 });
  const h = details(t, { server, live, body: () => episode(false, { next: 0.02 }) });
  const save = values => { Object.assign(h.JE.pluginConfig, values); live.change({ config: Object.keys(values) }); };
  assert.ok(await h.until(() => posters(h).length === 2));
  save({ ArrProgressActive: false });
  assert.equal(posters(h).length, 0);
  assert.equal(h.P.active(), true, 'arrival goes on');
  save({ ArrArrivalActive: false });
  const asked = server.calls.length;
  await h.sleep(80);
  assert.equal(server.calls.length, asked);
  save({ ArrProgressActive: true, ArrArrivalActive: true });
  assert.ok(await h.until(() => posters(h).length === 2));
});
