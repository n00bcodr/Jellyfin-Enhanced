import test from 'node:test';
import assert from 'node:assert/strict';
import { deferred, plain } from '../helpers/harness.mjs';
import { requestDialogs } from '../helpers/seerr-dialogs.mjs';
import { advance } from '../helpers/runtime/clock.mjs';

// The window that asks which seasons of a series to request: what it sends, how often it says so, and what it leaves behind.
const season = (seasonNumber, more = {}) => ({ seasonNumber, name: `Season ${seasonNumber}`, episodeCount: 8, airDate: '2020-01-01', ...more });
function open(t, { seasons, whole = true, requests = [], ...api } = {}) {
  const h = requestDialogs(t, { core: { api: { fetch: async () => ({}), plugin: async (path, options) => { if (options?.method === 'POST') requests.push(plain(options.body)); return { id: 1 }; } }, ui: { isTvLayout: () => false } } });
  Object.assign(h.api, {
    shouldShowAdvanced: () => false, fetchRequestSettings: async () => ({ partialRequestsEnabled: !whole, enableSpecialEpisodes: false }),
    fetchTvShowDetails: async () => ({ id: 42, seasons, externalIds: { tvdbId: 1 } }), ...api
  });
  return Object.assign(h, { requests, press: async () => { h.document.querySelector('.jellyseerr-modal-button-primary').click(); await advance(50); } });
}

test('a whole series asks for the seasons the window lists, not for announced ones that have no episodes yet', async t => {
  const h = open(t, { seasons: [season(0), season(1), season(2), season(3, { episodeCount: 0, airDate: null })] });
  await h.open.season();
  assert.deepEqual([...h.document.querySelectorAll('.jellyseerr-season-item')].map(row => row.dataset.seasonNumber), ['1', '2']);
  await h.press();
  assert.deepEqual(h.requests.map(body => body.seasons), [[1, 2]]);
});

test('a series of which nothing is out yet can still be asked for as a whole', async t => {
  const h = open(t, { seasons: [season(1, { episodeCount: 0 })] });
  await h.open.season();
  await h.press();
  assert.deepEqual(h.requests.map(body => body.seasons), [[1]]);
});

test('one request is announced once', async t => {
  const said = [];
  const h = open(t, { seasons: [season(1)] });
  for (const event of ['jellyseerr-media-requested', 'jellyseerr-tv-requested']) h.document.addEventListener(event, ({ detail }) => { said.push([event, plain(detail)]); });
  await h.open.season();
  await h.press();
  const detail = { tmdbId: '42', mediaType: 'tv', is4k: false };
  assert.deepEqual(said, [['jellyseerr-media-requested', detail], ['jellyseerr-tv-requested', detail]]);
});

test('a window that is closed stops asking for the dates of its seasons', async t => {
  const signals = [], hang = deferred();
  const look = (_id, _season, options) => { signals.push(options?.signal); return hang.promise; };
  const h = open(t, { whole: false, seasons: Array.from({ length: 30 }, (_, i) => season(i + 1, { airDate: null })), fetchTvSeasonDetails: look });
  await h.open.season();
  assert.equal(signals.length, 30);
  assert.ok(signals.every(signal => signal && !signal.aborted));
  h.document.querySelector('.jellyseerr-modal-close, .jellyseerr-modal-button-secondary').click();
  await advance(1000);
  assert.ok(signals.every(signal => signal.aborted));
});

/** The window as More Info opens it: `held` is the whole title, as it is on screen there. */
function fromMoreInfo(t, { held, known = { partialRequestsEnabled: true, enableSpecialEpisodes: false }, now = known, ...rest }) {
  const fresh = deferred(), asked = [];
  const h = open(t, {
    seasons: [], knownRequestSettings: () => known, fetchRequestSettings: async () => now, fetchTvShowDetails: async () => { asked.push('title'); return fresh.promise; },
    followUpOptions: details => ({ headers: { guarded: String(details?.jeSpoilerGuard === true) } }),
    fetchTvSeasonDetails: async (_id, number, { headers }) => { asked.push([number, headers.guarded]); return { episodes: [{ airDate: '2019-05-05' }] }; }, ...rest,
  });
  void h.ui.showSeasonSelectionModal(42, 'tv', 'Show', { id: 42, externalIds: { tvdbId: 1 }, ...held }, false, true);
  const list = () => h.document.querySelector('.jellyseerr-season-modal:not([aria-hidden="true"]) .jellyseerr-season-list');
  return Object.assign(h, { asked, fresh, list, rows: () => [...list()?.querySelectorAll('.jellyseerr-season-item') ?? []],
    boxes: () => [...list().querySelectorAll('.jellyseerr-season-item input')].map(box => !box.disabled) });
}

test('from More Info the seasons are there in the press itself, and what Seerr says of them now corrects them', async t => {
  const h = fromMoreInfo(t, { held: { seasons: [season(1), season(2), season(3)] } });
  assert.deepEqual(h.rows().map(row => row.dataset.seasonNumber), ['1', '2', '3'], 'before anything was answered');
  assert.equal(h.document.querySelectorAll('.jellyseerr-season-modal').length, 1);
  assert.equal(h.document.querySelector('.jellyseerr-season-modal .jellyseerr-modal-button-primary').disabled, false);
  assert.deepEqual(h.boxes(), [true, true, true]);
  await advance(50);
  h.rows()[0].querySelector('input').checked = true;
  h.fresh.resolve({ id: 42, externalIds: { tvdbId: 1 }, seasons: [season(1), season(2), season(3)], mediaInfo: { status: 4, seasons: [{ seasonNumber: 2, status: 3 }] } });
  await advance(50);
  assert.deepEqual(h.boxes(), [true, false, true], 'somebody else asked for the second one meanwhile');
  assert.equal(h.rows()[0].querySelector('input').checked, true, 'what was ticked stays');
  await h.press();
  assert.deepEqual(h.requests.map(body => body.seasons), [[1]]);
});

test('dates are asked for only once it is known whether Spoiler Guard is on for the show', async t => {
  const seasons = [season(1, { airDate: null })];
  const h = fromMoreInfo(t, { held: { seasons } });
  await advance(50);
  assert.deepEqual(h.asked, ['title']);
  h.fresh.resolve({ id: 42, externalIds: { tvdbId: 1 }, seasons, jeSpoilerGuard: true });
  await advance(50);
  assert.deepEqual(h.asked, ['title', [1, 'true']]);
  assert.match(h.rows()[0].textContent, /2019/);
});

test('a Seerr that was set to whole shows since the last window, or to single seasons, is followed in the open one', async t => {
  for (const partial of [true, false]) {
    const settings = partialRequestsEnabled => ({ partialRequestsEnabled, enableSpecialEpisodes: false });
    const seasons = [season(1), season(2)];
    const h = fromMoreInfo(t, { held: { seasons }, known: settings(!partial), now: settings(partial) });
    const all = () => !!h.list().querySelector('#jellyseerr-select-all-seasons');
    assert.deepEqual([all(), h.boxes()], [!partial, [!partial, !partial]]);
    h.fresh.resolve({ id: 42, externalIds: { tvdbId: 1 }, seasons });
    await advance(50);
    assert.deepEqual([all(), h.boxes()], [partial, [partial, partial]]);
    if (partial) h.list().querySelector('#jellyseerr-select-all-seasons').click();
    await h.press();
    assert.deepEqual(h.requests.map(body => body.seasons), [[1, 2]]);
  }
});

test('Specials that Seerr stopped taking go, and what goes or is switched off hands the focus on inside the window', async t => {
  const known = { partialRequestsEnabled: true, enableSpecialEpisodes: true }, seasons = [season(0), season(1)];
  for (const [partial, from] of [[true, '[data-season-number="0"] input'], [false, '#jellyseerr-select-all-seasons']]) {
    const h = fromMoreInfo(t, { held: { seasons }, known, now: { partialRequestsEnabled: partial, enableSpecialEpisodes: false } });
    await advance(50);
    assert.equal(h.rows().length, 2);
    h.rows()[0].querySelector('input').checked = true;
    h.list().querySelector(from).focus();
    h.fresh.resolve({ id: 42, externalIds: { tvdbId: 1 }, seasons });
    await advance(50);
    assert.deepEqual(h.rows().map(row => row.dataset.seasonNumber), ['1']);
    assert.ok(h.document.activeElement.matches('.jellyseerr-season-modal .jellyseerr-modal-button'), h.document.activeElement.outerHTML);
  }
});

test('Seerr does not answer: the window from More Info can still be used', async t => {
  const h = fromMoreInfo(t, { held: { seasons: [season(1)] } });
  h.fresh.resolve(null);
  await advance(50);
  h.rows()[0].querySelector('input').checked = true;
  await h.press();
  assert.deepEqual([h.requests.map(body => body.seasons), h.toasts.includes('jellyseerr_toast_no_season_info')], [[[1]], false]);
});

test('without the settings of Seerr, or from a card, the window waits for Seerr as before', async t => {
  const h = fromMoreInfo(t, { held: { seasons: [season(1)] }, known: null, now: { partialRequestsEnabled: true, enableSpecialEpisodes: false } });
  assert.deepEqual([h.rows().length, h.document.querySelector('.jellyseerr-season-modal').getAttribute('aria-busy')], [0, 'true']);
  h.fresh.resolve({ id: 42, externalIds: { tvdbId: 1 }, seasons: [season(1)] });
  await advance(50);
  assert.equal(h.rows().length, 1);
});
