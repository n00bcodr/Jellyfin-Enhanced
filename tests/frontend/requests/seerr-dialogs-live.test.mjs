// The request dialogs and the More Info window while they are open and an administrator changes the settings of Seerr
// (docs/rewrite/live.md): what the viewer typed and chose stays, and with Seerr off nothing of it is left.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deferred } from '../helpers/harness.mjs';
import { liveFixture } from '../helpers/live.mjs';
import { advance, settle } from '../helpers/runtime/clock.mjs';
import { requestDialogs } from '../helpers/seerr-dialogs.mjs';
import { moreInfoHarness, movie, realRequests, show } from '../helpers/seerr-details.mjs';

const server = (id, name, profiles = [[1, 'HD'], [2, 'Any']], more = {}) => ({ id, name, is4k: false, isDefault: id === 1, activeProfileId: profiles[0][0], activeDirectory: '/a',
  qualityProfiles: profiles.map(([profile, label]) => ({ id: profile, name: label })), rootFolders: [{ id: 1, path: '/a' }, { id: 2, path: '/b' }], tags: [], ...more });
const said = (...servers) => ({ servers, tags: [], users: [], currentUserId: null });

/** A request dialog of a kind, its server options filled in; `set` changes settings, `tell` says what else is different. */
async function dialog(t, kind, first = said(server(1, 'Main'), server(2, 'Other'))) {
  const { live, change } = liveFixture();
  const h = requestDialogs(t, { live });
  Object.assign(h.JE.pluginConfig, { JellyseerrEnabled: true });
  h.api.fetchUserQuota = async () => ({ movie: { limit: 5, used: 1, remaining: 4, days: 7 }, tv: { limit: 5, used: 1, remaining: 4, days: 7 } });
  const opening = h.open[kind]();
  await settle();
  h.options[0].resolve(first);
  await opening; await advance(200);
  const shown = () => h.dialogs().filter(one => one.getAttribute('aria-hidden') !== 'true');
  const prefix = kind === 'season' ? 'tv' : 'movie';
  return { ...h, shown, field: name => shown()[0].querySelector(`#${prefix}-${name}`),
    choose(name, value) { const select = this.field(name); select.value = value; select.dispatchEvent(new h.window.Event('change', { bubbles: true })); },
    async tell(what) { change(what); await advance(500); },
    async set(values) { Object.assign(h.JE.pluginConfig, values); await this.tell({ config: Object.keys(values) }); } };
}

for (const kind of ['movie', 'season', 'collection']) {
  test(`an open ${kind} dialog keeps what was chosen in it through any change, and goes with Seerr`, async t => {
    const h = await dialog(t, kind);
    const [open] = h.shown();
    h.choose('server', '2'); h.choose('quality', '2'); h.choose('folder', '/b');
    const chosen = () => ['server', 'quality', 'folder'].map(name => h.field(name).value);
    assert.deepEqual(chosen(), ['2', '2', '/b']);
    const box = open.querySelector('input[type="checkbox"]:not(:disabled):not([id*="select-all"])');
    if (box) box.checked = false;
    await h.set({ JellyseerrShowAdvanced: false, JellyseerrSingleSeasonRequestOnly: true, JellyseerrExcludeLibraryItems: true });
    await h.tell({ answers: true, words: true });
    assert.equal(h.options.length, 2, 'the servers are asked for again');
    h.options[1].resolve(said(server(1, 'Main'), server(2, 'Other')));
    await advance(500);
    assert.equal(h.shown()[0], open);
    assert.deepEqual(chosen(), ['2', '2', '/b']);
    if (box) assert.equal(box.checked, false);
    let back = 0;
    h.window.history.back = () => { back++; };
    await h.set({ JellyseerrEnabled: false });
    assert.equal(h.dialogs().length, 0);
    assert.equal(back, 1, 'its history entry goes too');
    assert.equal(h.document.body.classList.contains('jellyseerr-modal-is-open'), false);
    assert.deepEqual(h.toasts, []);
  });
}

test('the servers of another Seerr take the place of the ones listed; a choice stays only where its server is the same', async t => {
  const h = await dialog(t, 'movie');
  const listed = name => [...h.field(name).options].map(option => option.textContent).slice(1);
  h.choose('server', '2'); h.choose('quality', '2');
  await h.tell({ answers: true });
  h.options[1].resolve(said(server(1, 'Main'), server(2, 'Other', [[1, 'HD'], [2, 'Any'], [3, 'UHD']])));
  await advance(500);
  assert.deepEqual(listed('quality'), ['HD', 'Any', 'UHD']);
  assert.deepEqual([h.field('server').value, h.field('quality').value], ['2', '2']);
  await h.tell({ answers: true });
  h.options[2].resolve(said(server(2, 'Elsewhere', [[2, 'Small']], { isDefault: true }), server(5, 'Second', [[9, 'Big']])));
  await advance(500);
  assert.deepEqual(listed('server'), ['Elsewhere', 'Second']);
  assert.deepEqual([h.field('server').value, h.field('quality').value], ['2', '2'], 'its own defaults');
  h.choose('server', '5');
  assert.deepEqual(listed('quality'), ['Big'], 'the servers of before have no say');
  await h.tell({ answers: true });
  h.options[3].reject(new Error('down'));
  await advance(500);
  assert.equal(h.field('server').value, '5');
});

// Somebody who does not read the names is given "Radarr 2" and "#2" by every Seerr; `key` says which server it is.
for (const [what, more, chosen] of [['a choice', {}, ['2', '2', '#2']], ['a server that could not be read', { unread: true, qualityProfiles: [], rootFolders: [] }, ['2', '', '']]]) {
  test(`without the names ${what} stays while the server is the same, whatever else is new, and not into another Seerr`, async t => {
    const lists = (seerr, freeSpace) => said(...[1, 2].map(id => server(id, `Radarr ${id}`, undefined, { key: `${seerr}${id}`, activeDirectory: '#1',
      rootFolders: [{ id: 1, path: '#1', freeSpace }, { id: 2, path: '#2' }], ...(id === 2 ? more : {}) })));
    const h = await dialog(t, 'movie', lists('a', 1));
    h.choose('server', '2');
    if (!more.unread) { h.choose('quality', '2'); h.choose('folder', '#2'); }
    const values = () => ['server', 'quality', 'folder'].map(name => h.field(name).value);
    for (const [seerr, expected] of [['a', chosen], ['b', ['1', '1', '#1']]]) {
      await h.tell({ answers: true });
      h.options.at(-1).resolve(lists(seerr, 2));
      await advance(500);
      assert.deepEqual(values(), expected);
    }
  });
}

// "Request as" while another Seerr is saved (#5152): there every number is somebody else's.
const person = (id, displayName, jellyfinUserId = null) => ({ id, displayName, username: null, jellyfinUserId });
const people = (currentUserId, users, ...servers) => ({ ...said(...(servers.length ? servers : [server(1, 'Main'), server(2, 'Other')])), users, currentUserId });
const ME = 'admin', BOB = 'c799f011-678d-4423-bd7c-07d24c672de8', EVE = '7ef882cd307344279240d0eca8333a9f';
const BEFORE = people(1, [person(1, 'Me', ME), person(2, '<b>Bob</b>', BOB), person(3, 'Eve', EVE), person(4, 'Local')]);
/** The number of nobody but yourself is known as the page asks again: JE reads it anew only later. */
const AFTER = people(null, [person(1, 'Eve', EVE), person(2, 'Me', ME), person(3, 'Bob', BOB.replaceAll('-', '')), person(4, 'Local')]);

/**
 * A dialog with people to choose from; `sent` holds the requests (the number, and by what the server knows the person),
 * `press` is its Request button, `refuse` what Seerr answers instead of taking one.
 */
async function requestAs(t, kind, first = BEFORE) {
  const h = await dialog(t, kind, first), sent = [];
  h.JE.t = (key, values) => values ? `${key} ${values.name ?? values.title ?? values.count}` : key;
  h.JE.core.api.plugin = async (path, { body }) => {
    const { userId, requestedFor: meant } = body;
    sent.push([path, userId ?? 'myself', ...(meant ? [meant.jellyfinUserId ?? meant.name] : [])]);
    if (h.refuse) throw h.refuse;
    return {};
  };
  return Object.assign(h, { sent, press: async () => { h.shown()[0].querySelector('.jellyseerr-modal-button-primary').click(); await advance(200); },
    pick(name) { [...h.shown()[0].querySelectorAll('.jellyseerr-user-item')].find(item => item.textContent.endsWith(name)).click(); },
    reads: () => { const list = h.field('user'); return [list.options[list.selectedIndex]?.textContent ?? '', h.shown()[0].querySelector('.jellyseerr-user-toggle').lastElementChild?.textContent ?? '']; } });
}
const UNKNOWN = { status: 409, responseJSON: { code: 'request_as_unknown', message: 'The person', requestOutcome: 'not_sent' } };

for (const kind of ['movie', 'season', 'collection']) {
  test(`a ${kind} request stays for the same person when another Seerr is saved, and your own stays yours`, async t => {
    for (const [name, ...known] of [['<b>Bob</b>', 3, BOB.replaceAll('-', '')], ['Local', 4, 'Local'], ['Me', 'myself']]) {
      const h = await requestAs(t, kind);
      if (name !== 'Me') h.pick(name);
      h.choose('server', '2'); h.choose('quality', '2');
      await h.tell({ answers: true });
      h.options[1].resolve(AFTER);
      await advance(500);
      const shown = name === '<b>Bob</b>' ? 'Bob' : name;
      assert.deepEqual(h.reads(), [shown, shown]);
      assert.deepEqual([h.field('server').value, h.field('quality').value], ['2', '2'], 'the same server');
      await h.press();
      assert.deepEqual(h.sent, [['/jellyseerr/request', ...known]]);
      assert.equal(h.toasts.some(text => text.includes('request_as')), false);
    }
  });
}

test('your own request names nobody: another Seerr can be there before the page hears of it', async t => {
  const h = await requestAs(t, 'movie');
  assert.deepEqual(h.reads(), ['Me', 'Me']);
  await h.press();
  assert.deepEqual(h.sent, [['/jellyseerr/request', 'myself']]);
});

test('in the people of another Seerr you are who has your account, not who has the number you had', async t => {
  const h = await requestAs(t, 'movie', people(1, [person(1, 'Eve', EVE), person(2, 'Me', ME)]));
  assert.deepEqual(h.reads(), ['Me', 'Me']);
  h.pick('Eve');
  await h.press();
  assert.deepEqual(h.sent, [['/jellyseerr/request', 1, EVE]]);
  const without = await requestAs(t, 'movie', people(1, [person(1, 'Eve', EVE)]));
  assert.deepEqual(without.reads(), ['', '']);
  await without.press();
  assert.deepEqual(without.sent, [['/jellyseerr/request', 'myself']]);
});

test('somebody another Seerr does not know is not requested for: it is yourself again, and the page says so', async t => {
  const without = (...known) => people(null, [person(2, 'Me', ME), ...known]);
  const other = { ...without(), servers: [server(7, 'Else', undefined, { isDefault: true })] };
  for (const [name, text, answer] of [['<b>Bob</b>', '&lt;b&gt;Bob&lt;/b&gt;', without(person(3, '<b>Bob</b>'))], ['<b>Bob</b>', '&lt;b&gt;Bob&lt;/b&gt;', other],
    ['Local', 'Local', without(person(4, 'Other'))], ['Local', 'Local', without(person(5, 'Local'))], ['Local', 'Local', without(person(4, 'Local', EVE))],
    ['Eve', 'Eve', null], ['Eve', 'Eve', people(null, [])]]) {
    const h = await requestAs(t, 'movie');
    h.pick(name);
    assert.deepEqual(h.reads(), [name, name]);
    await h.tell({ answers: true });
    if (answer) h.options[1].resolve(answer); else h.options[1].reject(new Error('down'));
    await advance(500);
    assert.deepEqual(h.toasts, [`jellyseerr_request_as_yourself ${text}`]);
    const me = answer?.users.length === 0 ? '' : 'Me';
    assert.deepEqual(h.reads(), [me, me]);
    await h.press();
    assert.deepEqual(h.sent, [['/jellyseerr/request', 'myself']]);
  }
});

test('a request sent before the page has heard of another Seerr says who is meant, for the server to look up', async t => {
  const h = await requestAs(t, 'movie');
  h.pick('Eve');
  await h.tell({ answers: true });
  await h.press();
  assert.deepEqual(h.sent, [['/jellyseerr/request', 3, EVE]]);
  h.options[1].resolve(people(null, [person(3, 'Me', ME)]));
  await advance(500);
  assert.equal(h.toasts.some(text => text.includes('request_as')), false, 'nothing is said of a dialog that is gone');
});

test('the Seerr saved last decides, whichever answers first', async t => {
  const h = await requestAs(t, 'movie');
  h.pick('Eve');
  await h.tell({ answers: true });
  await h.tell({ answers: true });
  h.options[2].resolve(people(null, [person(8, 'Me', ME), person(9, 'Eve', EVE)]));
  h.options[1].resolve(people(null, [person(3, 'Me', ME)]));
  await advance(500);
  assert.deepEqual(h.reads(), ['Eve', 'Eve']);
  await h.press();
  assert.deepEqual(h.sent, [['/jellyseerr/request', 9, EVE]]);
});

for (const kind of ['movie', 'season', 'collection']) {
  test(`a ${kind} dialog still loading as another Seerr is saved asks that one too`, async t => {
    const { live, change } = liveFixture();
    const h = requestDialogs(t, { live }), title = deferred();
    Object.assign(h.JE.pluginConfig, { JellyseerrEnabled: true });
    for (const read of ['fetchTvShowDetails', 'fetchCollectionDetails']) { const answer = h.api[read]; h.api[read] = async (...args) => { await title.promise; return answer(...args); }; }
    const opening = h.open[kind]();
    await settle();
    assert.equal(h.dialogs().length, 1);
    change({ answers: true });
    await advance(200);
    title.resolve();
    h.options[0].resolve(BEFORE);
    await opening; await advance(200);
    assert.equal(h.options.length, 2);
    h.options[1].resolve(AFTER);
    await advance(200);
    const [open] = h.dialogs().filter(one => one.getAttribute('aria-hidden') !== 'true');
    assert.deepEqual([...open.querySelector(`#${kind === 'season' ? 'tv' : 'movie'}-user`).options].map(({ value, textContent }) => `${value} ${textContent}`), ['1 Eve', '2 Me', '3 Bob', '4 Local']);
  });

  test(`a ${kind} request the server knows nobody for says why, and nothing of it is another person's`, async t => {
    const h = await requestAs(t, kind);
    h.pick('<b>Bob</b>');
    h.refuse = UNKNOWN;
    if (kind === 'collection') h.expectConsoleError(/Failed to request movie 2/);
    await h.press();
    assert.equal(h.toasts.length, 1);
    assert.match(h.toasts[0], /jellyseerr_err_request_as_unknown/);
    if (kind === 'collection') return;
    // Its dialog opens with what was chosen: for the same person, by whom they are in the Seerr of now.
    for (const [answer, reads, said] of [[AFTER, 'Bob', 1], [people(1, [person(1, 'Me', ME), person(2, 'Eve', EVE)]), 'Me', 2]]) {
      const opening = h.open[kind]();
      await settle();
      h.options.at(-1).resolve(answer);
      await opening; await advance(200);
      assert.deepEqual(h.reads(), [reads, reads]);
      assert.equal(h.toasts.length, said);
      h.shown()[0].querySelector('.jellyseerr-modal-button-secondary').click();
      await advance(500);
    }
    assert.equal(h.toasts[1], 'jellyseerr_request_as_yourself &lt;b&gt;Bob&lt;/b&gt;');
  });
}

test('a collection request whose folder is gone says so', async t => {
  const h = await requestAs(t, 'collection');
  h.expectConsoleError(/Failed to request movie 2/);
  h.refuse = { status: 409, responseJSON: { code: 'folder_unknown', message: 'The folder', requestOutcome: 'not_sent' } };
  await h.press();
  assert.match(h.toasts.join(), /jellyseerr_err_folder_unknown/);
});

test('a dialog closed before its lists are there says nothing of the person chosen before', async t => {
  const h = await requestAs(t, 'movie');
  h.pick('<b>Bob</b>');
  h.refuse = UNKNOWN;
  await h.press();
  const opening = h.open.movie();
  await settle();
  h.shown()[0].querySelector('.jellyseerr-modal-button-secondary').click();
  await advance(500);
  h.options.at(-1).resolve(people(1, [person(1, 'Me', ME)]));
  await opening; await advance(200);
  assert.equal(h.toasts.length, 1);
});

test('"Request as" keeps the focus when its people are listed anew', async t => {
  const h = await requestAs(t, 'movie');
  h.shown()[0].querySelector('.jellyseerr-user-toggle').focus();
  await h.tell({ answers: true });
  h.options[1].resolve(AFTER);
  await advance(500);
  const toggle = h.shown()[0].querySelector('.jellyseerr-user-toggle');
  assert.ok(toggle.isConnected && h.document.activeElement === toggle);
});

test('the quota line leaves an open dialog with its setting', async t => {
  const h = await dialog(t, 'movie');
  assert.ok(h.shown()[0].querySelector('.jellyseerr-quota-chip'));
  await h.set({ JellyseerrShowQuotaInfo: false });
  assert.equal(h.shown()[0].querySelector('.jellyseerr-quota-chip'), null);
});

/** The More Info window of a title. */
async function moreInfo(t, { type = 'movie', config = {}, details, ...rest } = {}) {
  const { live, change } = liveFixture();
  const now = { details: type === 'tv' ? show(1) : movie(1, { overview: 'Before' }), asked: 0 };
  const h = moreInfoHarness(t, { ...rest, je: { live }, config: { JellyseerrEnabled: true, ...config },
    details: details ?? (async () => { now.asked++; return structuredClone(now.details); }) });
  h.window.history.back = () => h.window.dispatchEvent(new h.window.PopStateEvent('popstate', { state: null }));
  await h.P.open(1, type);
  await h.settle();
  const page = { h, now,
    window: () => { const modal = h.modal; return modal && !modal._isClosing ? modal : null; },
    find: selector => h.document.querySelector(`.je-more-info-modal ${selector}`),
    async tell(what) { now.asked = 0; change(what); await h.settle(); await h.settle(); },
    async set(values) { Object.assign(h.JE.pluginConfig, values); await page.tell({ config: Object.keys(values) }); } };
  return page;
}

test('More Info goes with Seerr, also with a QR code over it', async t => {
  const m = await moreInfo(t);
  m.h.JE.core.ui.isTvLayout = () => true;
  const link = Object.assign(m.h.document.createElement('button'), { type: 'button' });
  link.dataset.qr = 'https://www.themoviedb.org/movie/1?language=en';
  link.setAttribute('aria-label', m.h.internal.phoneLabel('TMDB'));
  m.h.window.HTMLCanvasElement.prototype.getContext = () => ({ fillRect() {} });
  m.window().appendChild(link);
  link.click();
  assert.ok(m.find('.je-phone'));
  await m.set({ JellyseerrEnabled: false });
  assert.equal(m.window(), null);
});

test('its request buttons are those of the settings of now, for films and for series', async t => {
  for (const [type, setting] of [['movie', 'JellyseerrEnable4KRequests'], ['tv', 'JellyseerrEnable4KTvRequests']]) {
    const m = await moreInfo(t, { type });
    const actions = () => m.find('[data-mount="je-actions"]').innerHTML;
    const before = actions(), content = m.find('.modal-content');
    assert.equal(m.find('.jellyseerr-split-arrow'), null);
    await m.set({ [setting]: true });
    assert.ok(m.find('.jellyseerr-split-arrow'), type);
    await m.set({ [setting]: false });
    assert.equal(actions(), before);
    assert.equal(m.find('.modal-content'), content, 'the rest stays as it is');
    assert.equal(m.now.asked, 0);
  }
});

test('with other answers of Seerr it is asked for again and drawn where it was read', async t => {
  const m = await moreInfo(t, { ratings: async () => ({ rt: { criticsScore: 90, url: 'https://www.rottentomatoes.com/x' } }) });
  const modal = m.window(), content = m.find('.modal-content');
  await m.tell({ answers: true });
  assert.equal(m.now.asked, 1);
  assert.equal(m.find('.modal-content'), content, 'the same title is not drawn again');
  const ratings = m.find('.je-more-info-rating-percent').textContent;
  m.find('.modal-container').scrollTop = 300;
  m.now.details = movie(1, { overview: 'After', mediaInfo: { status: 5, jellyfinMediaId: 'lib-1' } });
  await m.tell({ answers: true });
  assert.equal(m.window(), modal);
  assert.match(modal.textContent, /After/);
  assert.equal(m.find('.jellyseerr-request-button:not([disabled])'), null, 'available now');
  assert.equal(m.find('.modal-container').scrollTop, 300);
  assert.equal(m.find('.je-more-info-rating-percent').textContent, ratings);
  const { fetchMediaDetails } = m.h.internal;
  m.h.internal.fetchMediaDetails = async () => { throw new Error('down'); };
  await m.tell({ answers: true });
  assert.match(modal.textContent, /After/, 'what is shown stays while Seerr is away');
  m.h.internal.fetchMediaDetails = fetchMediaDetails;
  m.now.details = null;
  await m.tell({ answers: true });
  assert.equal(m.window(), null, 'a title the viewer may not see any more');
});

test('a title Seerr has no ratings for keeps its TMDB score when it is drawn again', async t => {
  let overview = 'Before';
  const m = await moreInfo(t, { details: async () => movie(1, { overview, voteAverage: 7.4 }), ratings: async () => { throw new Error('404'); } });
  const score = () => m.find('[data-mount="ratings"]').textContent.trim();
  assert.equal(score(), '74%');
  overview = 'After';
  await m.tell({ answers: true });
  assert.match(m.window().textContent, /After/);
  assert.equal(score(), '74%');
  assert.equal(m.find('.je-more-info-ratings-skeleton'), null, 'nothing is on its way any more');
});

test('its streaming row follows the region', async t => {
  const providers = (region, name) => ({ iso_3166_1: region, flatrate: [{ id: 1, name, logoPath: '/x.png' }] });
  const m = await moreInfo(t, { config: { DEFAULT_REGION: 'US' }, details: async () => movie(1, { watchProviders: [providers('US', 'American'), providers('DE', 'German'), providers('FR', 'French')] }) });
  const row = () => m.find('.je-more-info-providers-list').getAttribute('title');
  assert.equal(row(), 'US');
  await m.set({ DEFAULT_REGION: 'DE' });
  assert.equal(row(), 'DE');
  m.h.JE.jellyseerrAPI.getStreamingRegion = async () => (m.h.JE.jellyseerrAPI.streamingRegion = 'FR');
  await m.set({ ElsewhereUseSeerrRegion: true });
  assert.equal(row(), 'FR');
  m.h.JE.userConfig.elsewhere = { Region: 'US' };
  await m.set({ ElsewhereUseSeerrRegion: false });
  assert.equal(row(), 'US');
});

test('its words follow the language, those of its Close and Refresh too', async t => {
  const m = await moreInfo(t);
  m.h.JE.t = key => `de ${key}`;
  await m.tell({ words: true });
  assert.match(m.find('.modal-close').getAttribute('aria-label'), /^de /);
  assert.match(m.find('.modal-refresh').title, /^de /);
  assert.match(m.find('.overview-section h3').textContent, /^de /);
});

test('a request that goes through while it is asked for again stays in it', async t => {
  const m = await moreInfo(t), older = deferred();
  realRequests(m.h, async () => ({ id: 7 }));
  m.h.internal.fetchMediaDetails = () => older.promise;
  await m.tell({ answers: true });
  m.find('.jellyseerr-request-button').click();
  await m.h.settle();
  assert.equal(m.find('.jellyseerr-request-button:not([disabled])'), null);
  older.resolve(movie(1, { overview: 'After' }));
  await m.h.settle();
  assert.match(m.window().textContent, /After/);
  assert.equal(m.find('.jellyseerr-request-button:not([disabled])'), null, 'Seerr did not know of it when it was asked');
});

test('More Info waits while a dialog is over it or its request is on the way', async t => {
  const answer = deferred();
  const m = await moreInfo(t, { api: { requestMedia: () => answer.promise } });
  m.find('.jellyseerr-request-button').click();
  await m.tell({ answers: true });
  assert.equal(m.now.asked, 0);
  answer.resolve({ media: { status: 2 } });
  await m.h.settle();
  m.h.document.body.classList.add('jellyseerr-modal-is-open');
  await m.tell({ answers: true });
  assert.equal(m.now.asked, 0);
  m.h.document.body.classList.remove('jellyseerr-modal-is-open');
  await m.tell({ answers: true });
  assert.equal(m.now.asked, 1);
});

for (const [kind, side] of [['movie', 'movie'], ['season', 'tv']]) test(`the quota line of the ${kind} window has its place from the start once it was seen, and never an old number`, async t => {
  const h = requestDialogs(t), quota = remaining => ({ [side]: { limit: 5, used: 5 - remaining, remaining, days: 7 } });
  const reads = [];
  h.api.fetchUserQuota = () => { const read = deferred(); reads.push(read); return read.promise; };
  h.api.shouldShowAdvanced = () => false;
  Object.assign(h.api, { fetchAdvancedRequestData: async () => said(server(1, 'Main')) });
  const open = async () => { await h.open[kind](); await settle(); return h.dialogs().at(-1); };
  const line = dialog => dialog.querySelector('.jellyseerr-quota-chip');
  const first = await open();
  assert.equal(line(first), null, 'nobody knows yet whether there is a quota');
  reads[0].resolve(quota(4)); await settle();
  assert.equal(line(first).style.visibility, '');
  const few = dialog => line(dialog).classList.contains('jellyseerr-quota-chip-warning');
  assert.equal(few(first), false);
  first.querySelector('.jellyseerr-modal-button-secondary').click(); await advance(400);
  const second = await open(), body = second.querySelector('.jellyseerr-modal-body');
  assert.equal(line(second).style.visibility, 'hidden');
  assert.equal(body.firstElementChild, line(second));
  const below = [...body.children].slice(1);
  reads[1].resolve(quota(1)); await settle();
  assert.equal(line(second).style.visibility, '');
  assert.equal(few(second), true, 'the number of now');
  assert.deepEqual([...body.children].slice(1), below, 'nothing else moved');
  second.querySelector('.jellyseerr-modal-button-secondary').click(); await advance(400);
  h.signIn('guest');
  assert.equal(line(await open()), null, 'another person: nothing of the one before');
});
