// A press on Request answers at once, also when Seerr is slow or dead: every card and window shows it with the press, and
// everything is as it was when Seerr did not take it. No test here waits between a press and what it looks at.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deferred, disablingBlurs, plain } from '../helpers/harness.mjs';
import { requestDialogs } from '../helpers/seerr-dialogs.mjs';
import { advance, settle } from '../helpers/runtime/clock.mjs';

const REFUSED = { status: 409, responseJSON: { message: 'Seerr says no', requestOutcome: 'rejected' } };
const LOST = Object.assign(new Error('no answer'), { name: 'AbortError' });
const film = (id, more = {}) => ({ id, mediaType: 'movie', title: `Film ${id}`, ...more });

/** Cards on a page over a Seerr whose answers the test gives: `sent` holds each request with its `resolve` and `reject`. */
function page(t, { config = {}, details = async () => ({}), account = { active: true, userFound: true } } = {}) {
  const sent = [], reads = [], taps = [];
  const h = requestDialogs(t, { core: {
    api: {
      fetch: async url => { const path = String(url).split('/jellyseerr')[1]; reads.push(path); return path === '/user-status' ? account : /^\/(movie|tv)\/\d+$/.test(path) ? details(path) : {}; },
      plugin: (path, options) => { const answer = deferred(); sent.push({ path, body: plain(options.body), ...answer }); return answer.promise; },
    },
    ui: { isTvLayout: () => false, addTouchTapListener() {}, addDelegatedTouchTapListener(_root, resolve, onTap) { taps.push({ resolve, onTap }); } },
  } });
  Object.assign(h.JE.pluginConfig, { JellyseerrEnabled: true, JellyseerrShowAdvanced: false, ...config });
  h.api.shouldShowAdvanced = () => h.JE.pluginConfig.JellyseerrShowAdvanced;
  for (const file of ['badges', 'cards', 'buttons', 'results']) h.load(`jellyseerr/ui/ui-${file}.js`);
  const row = h.document.createElement('div'), outside = h.document.createElement('div');
  h.document.body.append(row, outside);
  const over = (card, type) => card.querySelector('.cardScalable').dispatchEvent(new h.window.MouseEvent(type, { bubbles: true, relatedTarget: outside }));
  return Object.assign(h, {
    sent, row, titleReads: () => reads.filter(path => /^\/(movie|tv)\/\d+$/.test(path)),
    card(item, open = true) { const card = h.ui.createJellyseerrCard(item, true, true); row.append(card); if (open) over(card, 'mouseover'); return card; },
    leave: card => over(card, 'mouseout'), enter: card => over(card, 'mouseover'),
    /** A finger on the poster of a card whose row knows of it. */
    tap(card) {
      const poster = card.querySelector('.jellyseerr-poster-image');
      poster.addEventListener('touchend', event => { for (const { resolve, onTap } of taps) { const hit = resolve(poster); if (hit) onTap(event, hit); } }, { once: true });
      poster.dispatchEvent(new h.window.Event('touchend', { bubbles: true, cancelable: true }));
    },
    button: card => card.querySelector('.jellyseerr-request-button'),
    asked: card => [card.querySelector('.jellyseerr-status-badge')?.classList.contains('status-requested') ?? false, card.querySelector('.jellyseerr-request-button')?.disabled ?? null],
  });
}

test('one press marks every card of the film, and a refusal takes exactly that back and says it once', async t => {
  const h = page(t);
  const first = h.card(film(1)), again = h.card(film(1)), series = h.card({ id: 1, mediaType: 'tv', name: 'Series 1' }), other = h.card(film(2));
  const before = h.row.innerHTML;
  h.button(first).click();
  assert.deepEqual([first, again, series, other].map(h.asked), [[true, true], [true, true], [false, false], [false, false]]);
  assert.equal(h.sent.length, 0, 'shown before anything was sent');
  await settle();
  assert.deepEqual(h.sent.map(({ body }) => body), [{ mediaType: 'movie', mediaId: 1 }]);
  h.sent[0].reject(REFUSED); await settle();
  assert.equal(h.row.innerHTML, before);
  assert.deepEqual(h.toasts, ['jellyseerr_not_requested Seerr says no']);
  assert.deepEqual(h.titleReads(), []);
});

test('a Seerr that never answers holds nothing up: the press is on screen, and what it was comes back with the end of the wait', async t => {
  const h = page(t, { details: async () => ({ id: 1, mediaInfo: { status: 1 } }) });
  const card = h.card(film(1));
  h.button(card).click();
  await advance(25_000);
  assert.deepEqual(h.asked(card), [true, true]);
  h.sent[0].reject(LOST); await settle();
  assert.deepEqual(h.asked(card), [false, false]);
  assert.match(h.toasts[0], /^Film 1: Request status unknown/);
  assert.deepEqual(h.titleReads(), ['/movie/1'], 'nobody knows: Seerr is asked once');
});

test('a request whose outcome was unknown and that Seerr has after all is shown', async t => {
  const h = page(t, { details: async () => ({ id: 1, mediaInfo: { status: 2, requests: [] } }) });
  const card = h.card(film(1));
  h.button(card).click(); await settle();
  h.sent[0].reject(LOST); await settle();
  assert.equal(h.button(card).disabled, true);
  assert.equal(h.sent.length, 1, 'never sent again by itself');
});

test('a card and an overview that are drawn while a request is on its way show it too, and are taken back with the rest', async t => {
  const h = page(t);
  const card = h.card(film(1));
  h.button(card).click();
  h.leave(card); h.enter(card);
  assert.deepEqual(h.asked(card), [true, true]);
  const late = h.card(film(1));
  assert.deepEqual(h.asked(late), [true, true]);
  await settle(); h.sent[0].reject(REFUSED); await settle();
  assert.deepEqual([card, late].map(h.asked), [[false, false], [false, false]]);
});

test('what Seerr took stays on the cards, waiting or approved as Seerr says, without a read', async t => {
  for (const [status, media] of [[1, 2], [2, 3]]) {
    const h = page(t), item = film(1), card = h.card(item);
    h.button(card).click(); await settle();
    h.sent[0].resolve({ id: 9, status, media: { status: 1 } }); await settle();
    assert.equal(item.mediaInfo.status, media);
    h.leave(card); h.enter(card);
    assert.equal(h.button(card).disabled, true);
    assert.deepEqual(h.titleReads(), []);
    assert.deepEqual(h.toasts, []);
  }
});

test('the regular and the 4K copy are asked for beside each other, and only the refused one comes back', async t => {
  const h = page(t, { config: { JellyseerrEnable4KRequests: true } });
  h.load('jellyseerr/jellyseerr.js');
  const card = h.card(film(1)), arrow = () => card.querySelector('.jellyseerr-split-arrow');
  h.button(card).click();
  arrow().click(); h.document.querySelector('.jellyseerr-4k-popup-item').click();
  assert.deepEqual([h.button(card).disabled, arrow().disabled, !!h.document.querySelector('.jellyseerr-4k-popup')], [true, true, false]);
  await settle();
  const fourK = h.sent.filter(({ body }) => body.is4k === true);
  assert.deepEqual([h.sent.length, fourK.length], [2, 1], 'neither waits for the other');
  fourK[0].reject(REFUSED); await settle();
  assert.deepEqual([h.button(card).disabled, arrow().disabled], [true, false]);
});

test('who may ask Seerr for 4K only presses that on the card itself: asked for once, taken back with a refusal, and says so when Seerr has it', async t => {
  const h = page(t, { config: { JellyseerrEnable4KRequests: true, JellyseerrEnable4KTvRequests: true }, account: { active: true, userFound: true, canRequest: { movie: false, tv: false, movie4k: true, tv4k: true } } });
  h.load('jellyseerr/jellyseerr.js');
  await h.api.checkUserStatus();
  const card = h.card(film(1)), offered = () => [...card.querySelectorAll('.jellyseerr-overview button')].map(button => [button.textContent, button.disabled]);
  assert.deepEqual(offered(), [['jellyseerr_btn_request_4k', false]]);
  h.button(card).click();
  assert.deepEqual(offered(), [['jellyseerr_btn_requested_4k', true]]);
  h.button(card).click(); await settle();
  assert.deepEqual(h.sent.map(({ body }) => body), [{ mediaType: 'movie', mediaId: 1, is4k: true }]);
  h.sent[0].reject(REFUSED); await settle();
  assert.deepEqual(offered(), [['jellyseerr_btn_request_4k', false]]);
  h.button(card).focus();
  h.button(card).click(); await settle();
  h.sent[1].resolve({ id: 9, status: 2 }); await settle();
  assert.deepEqual(offered(), [['jellyseerr_btn_requested_4k', true]]);
  assert.ok(card.contains(h.document.activeElement), 'a remote is still on the card');

  // Of a series that opens its seasons, for 4K.
  const series = h.card({ id: 42, mediaType: 'tv', name: 'Show' });
  h.button(series).click(); await settle();
  assert.equal(h.dialogs().at(-1).querySelector('#jellyseerr-modal-title').textContent, 'jellyseerr_modal_title - 4K');
});

test('another person who signs in meanwhile finds the cards as they were, and hears of nothing', async t => {
  const h = page(t), card = h.card(film(1));
  h.button(card).click(); await settle();
  h.signIn('guest');
  assert.deepEqual(h.asked(card), [false, false]);
  assert.deepEqual(plain(h.JE.internals.jellyseerrCore?.own?.seerrAsked ?? []), []);
  h.sent[0].reject(REFUSED); await settle();
  assert.deepEqual(h.asked(card), [false, false]);
  assert.deepEqual(h.toasts, []);
});

const server = (id, name) => ({ id, name, is4k: false, isDefault: id === 1, activeProfileId: 1, activeDirectory: '/a', qualityProfiles: [{ id: 1, name: 'HD' }, { id: 2, name: 'Any' }], rootFolders: [{ id: 1, path: '/a' }, { id: 2, path: '/b' }], tags: [] });
const OPTIONS = { servers: [server(1, 'Main'), server(2, 'Other')], tags: [], users: [], currentUserId: null };
/** Opens the window and fills it; the last window on the page is the one that shows. */
async function open(h, kind) {
  const opening = h.open[kind](), asked = h.options.length;
  await settle();
  if (h.options.length > asked || kind === 'movie') h.options.at(-1).resolve(OPTIONS);
  await opening; await advance(200);
  const dialog = h.dialogs().filter(one => one.getAttribute('aria-hidden') !== 'true').at(-1);
  const field = name => dialog.querySelector(`#${kind === 'season' ? 'tv' : 'movie'}-${name}`);
  return { dialog, field, choose(name, value) { field(name).value = value; field(name).dispatchEvent(new h.window.Event('change', { bubbles: true })); },
    chosen: () => ['server', 'quality', 'folder'].map(name => field(name).value),
    press: () => dialog.querySelector('.jellyseerr-modal-button-primary').click(), closed: () => dialog.getAttribute('aria-hidden') === 'true' || !dialog.isConnected };
}

test('the film window goes with the press and marks the cards; after a refusal it opens again with what was chosen, for that person only', async t => {
  const h = page(t, { config: { JellyseerrShowAdvanced: true } }), card = h.card(film(7), false);
  const first = await open(h, 'movie');
  first.choose('server', '2'); first.choose('quality', '2'); first.choose('folder', '/b');
  first.press();
  assert.equal(first.closed(), true);
  assert.deepEqual(h.asked(card), [true, null]);
  await settle();
  assert.deepEqual(h.sent.map(({ body }) => [body.mediaId, body.serverId, body.profileId, body.rootFolder]), [[7, 2, 2, '/b']]);
  h.sent[0].reject(REFUSED); await settle();
  assert.deepEqual(h.asked(card), [false, null]);
  assert.deepEqual(h.toasts, ['jellyseerr_not_requested Seerr says no']);
  assert.deepEqual((await open(h, 'movie')).chosen(), ['2', '2', '/b']);
  h.signIn('guest');
  assert.deepEqual((await open(h, 'movie')).chosen(), ['1', '1', '/a']);
});

test('the season window goes with the press; after a refusal it opens again with the seasons that were ticked', async t => {
  const h = page(t), card = h.card({ id: 42, mediaType: 'tv', name: 'Show' }, false);
  h.api.fetchRequestSettings = async () => ({ partialRequestsEnabled: true, enableSpecialEpisodes: false });
  h.api.fetchTvShowDetails = async () => ({ id: 42, name: 'Show', externalIds: { tvdbId: 1 }, seasons: [1, 2, 3].map(seasonNumber => ({ seasonNumber, episodeCount: 8, airDate: '2020-01-01' })) });
  const boxes = ({ dialog }) => [...dialog.querySelectorAll('.jellyseerr-season-item .jellyseerr-season-checkbox')];
  const first = await open(h, 'season');
  boxes(first)[1].checked = true;
  first.press();
  assert.equal(first.closed(), true);
  assert.deepEqual(h.asked(card), [true, null]);
  await settle();
  assert.deepEqual(h.sent.map(({ body }) => body.seasons), [[2]]);
  h.sent[0].reject(REFUSED); await settle();
  assert.deepEqual(h.asked(card), [false, null]);
  assert.deepEqual(h.toasts, ['jellyseerr_not_requested Seerr says no']);
  assert.deepEqual(boxes(await open(h, 'season')).map(box => box.checked), [false, true, false]);
});

test('a collection answers with the press on all its films, and none says that it was requested before it is sent', async t => {
  const h = page(t), cards = [1, 2, 3].map(id => h.card(film(id)));
  h.api.fetchCollectionDetails = async () => ({ parts: [1, 2, 3].map(id => ({ id, title: `Film ${id}` })) });
  h.expectConsoleError(/Failed to request movie 2/);
  const says = () => cards.map(card => [h.button(card).textContent, h.asked(card)[0]]);
  const REQUESTED = ['jellyseerr_btn_requested', true], WAITS = ['jellyseerr_btn_requesting', false], IDLE = ['jellyseerr_btn_request', false];
  assert.deepEqual(says(), [IDLE, IDLE, IDLE]);
  const window = await open(h, 'collection');
  window.press();
  assert.equal(window.closed(), true);
  assert.deepEqual(says(), [REQUESTED, WAITS, WAITS]);
  assert.ok(cards.every(card => h.button(card).disabled));
  assert.deepEqual(h.toasts, ['jellyseerr_toast_collection_requesting']);
  await settle();
  const late = h.card(film(3));
  assert.deepEqual([h.button(late).textContent, h.asked(late)[0]], WAITS, 'a card drawn meanwhile too');
  const again = await open(h, 'collection');
  assert.deepEqual([...again.dialog.querySelectorAll('.jellyseerr-collection-movie-row .jellyseerr-season-status')].map(status => status.textContent).slice(1), ['jellyseerr_btn_requesting', 'jellyseerr_btn_requesting']);
  assert.equal(h.sent.length, 1, 'the quota is counted with each');
  h.sent[0].resolve({ id: 1, status: 2 }); await settle();
  assert.deepEqual([h.sent.length, ...says().slice(1)], [2, REQUESTED, WAITS]);
  h.sent[1].reject(REFUSED); await settle();
  assert.deepEqual([h.sent.length, ...says().slice(1)], [3, IDLE, REQUESTED]);
  h.sent[2].resolve({ id: 3, status: 2 }); await settle();
  assert.deepEqual(cards.map(card => h.asked(card)[0]), [true, false, true]);
  assert.equal(h.toasts.at(-1), 'jellyseerr_toast_collection_requested_count jellyseerr_toast_collection_failed_count');
});

test('an OK that is held down a moment too long presses nothing of what has the focus next', async t => {
  const h = page(t), opened = [];
  h.JE.pluginConfig.JellyseerrUseMoreInfoModal = true;
  h.JE.jellyseerrMoreInfo = { open: (...title) => { opened.push(title); } };
  const card = h.card(film(1)), poster = card.querySelector('.jellyseerr-poster-image');
  const key = (type, repeat = false) => { const event = new h.window.KeyboardEvent(type, { key: 'Enter', repeat, bubbles: true, cancelable: true }); h.document.activeElement.dispatchEvent(event); return event.defaultPrevented; };
  h.button(card).focus();
  key('keydown'); h.button(card).click();
  assert.equal(h.document.activeElement, poster);
  const overview = () => card.querySelector('.jellyseerr-overview'), before = overview();
  assert.equal(key('keydown', true), true);
  assert.equal(overview(), before); assert.deepEqual(opened, []);
  key('keyup'); key('keydown');
  assert.ok(overview() !== before || opened.length, 'the next press counts');
  await settle(); h.sent[0].resolve({ id: 1, status: 2 }); await settle();
});

test('an OK that opened something does not press the Request button in it, until it is let go', async t => {
  const h = page(t);
  h.JE.core.ui.isTvLayout = () => true;
  const card = h.card(film(1), false), poster = card.querySelector('.jellyseerr-poster-image');
  const key = (type, repeat = false) => { const event = new h.window.KeyboardEvent(type, { key: 'Enter', repeat, bubbles: true, cancelable: true }); h.document.activeElement.dispatchEvent(event); return event.defaultPrevented; };
  poster.focus(); key('keydown');
  assert.equal(h.document.activeElement, h.button(card), 'its overview, with Request under the focus');
  assert.equal(key('keydown', true), true);
  key('keyup');
  assert.equal(key('keydown'), false, 'the next one is the button\'s');
  key('keyup');
  await open(h, 'collection');
  assert.equal(key('keydown', true), true, 'and so for a window');
  key('keyup');
  assert.equal(key('keydown', true), false);
});

test('the browser asks before the page is closed over films of a collection that were not sent yet, and never after', async t => {
  const h = page(t);
  const asks = () => { const leave = new h.window.Event('beforeunload', { cancelable: true }); h.window.dispatchEvent(leave); return leave.defaultPrevented; };
  h.api.fetchCollectionDetails = async () => ({ parts: [1, 2].map(id => ({ id, title: `Film ${id}` })) });
  (await open(h, 'collection')).press(); await settle();
  assert.deepEqual([h.sent.length, asks()], [1, true]);
  h.sent[0].resolve({ id: 1, status: 2 }); await settle();
  assert.deepEqual([h.sent.length, asks()], [2, false], 'the last one is on its way');
});

test('a film that was just asked for from its card is not chosen again in its collection', async t => {
  const h = page(t), card = h.card(film(1));
  h.api.fetchCollectionDetails = async () => ({ parts: [1, 2].map(id => ({ id, title: `Film ${id}` })) });
  h.button(card).click(); await settle();
  const { dialog, press } = await open(h, 'collection');
  assert.deepEqual([...dialog.querySelectorAll('.jellyseerr-collection-movie-row input')].map(box => [box.checked, box.disabled]), [[false, true], [true, false]]);
  press(); await settle();
  assert.deepEqual(h.sent.map(({ body }) => body.mediaId), [1, 2]);
});

test('an overview opened by a tap still closes with a tap beside the card once Seerr has the request', async t => {
  const h = page(t), card = h.card(film(1));
  h.leave(card); assert.equal(card.querySelector('.jellyseerr-overview'), null);
  h.tap(card); await advance(1);
  h.button(card).click(); await settle();
  h.sent[0].resolve({ id: 9, status: 2 }); await settle(); await advance(1);
  assert.ok(card.querySelector('.jellyseerr-overview'));
  h.document.body.click();
  assert.equal(card.querySelector('.jellyseerr-overview'), null);
});

test('one season taken and the next refused: the cards show what Seerr has, not what was before both', async t => {
  const h = page(t), card = h.card({ id: 42, mediaType: 'tv', name: 'Show' }, false);
  h.api.fetchRequestSettings = async () => ({ partialRequestsEnabled: true, enableSpecialEpisodes: false });
  let mediaInfo;
  h.api.fetchTvShowDetails = async () => ({ id: 42, name: 'Show', mediaInfo, externalIds: { tvdbId: 1 }, seasons: [1, 2].map(seasonNumber => ({ seasonNumber, episodeCount: 8, airDate: '2020-01-01' })) });
  for (const season of [0, 1]) {
    const window = await open(h, 'season');
    window.dialog.querySelectorAll('.jellyseerr-season-item .jellyseerr-season-checkbox')[season].checked = true;
    window.press();
  }
  await settle();
  h.sent[0].resolve({ id: 1, status: 2 }); await settle();
  mediaInfo = { status: 3, requests: [] };
  h.sent[1].reject(REFUSED); await settle();
  assert.deepEqual(h.sent.map(({ body }) => body.seasons), [[1], [2]]);
  assert.equal(card.querySelector('.jellyseerr-status-badge').style.display, 'flex');
  assert.equal(h.asked(card)[0], true);
});

test('once Seerr has the request of a show, its mark and its button say what Seerr says of the show', async t => {
  const rows = (...status) => status.map((one, at) => ({ seasonNumber: at + 1, status: one })), specials = { seasonNumber: 0, status: 1 };
  const asked = { status: 1, is4k: false, seasons: [{ seasonNumber: 1, status: 1 }] };
  for (const [name, mediaInfo, mark, button] of [
    ['no rows for its seasons yet', { status: 3, seasons: [] }, 'requested', 'jellyseerr_btn_request'],
    ['no rows, and somebody has to say yes', { status: 2, seasons: [] }, 'pending', 'jellyseerr_btn_pending'],
    ['rows from before the request', { status: 2, seasons: rows(1, 1) }, 'pending', 'jellyseerr_btn_pending'],
    ['a row for the specials only', { status: 3, seasons: [specials] }, 'requested', 'jellyseerr_btn_request'],
    ['every season asked for', { status: 3, seasons: rows(3, 3) }, 'requested', 'jellyseerr_btn_request'],
    ['one season asked for', { status: 3, seasons: rows(3, 1) }, 'requested', 'jellyseerr_btn_request'],
    ['one there, one asked for', { status: 4, seasons: rows(5, 3) }, 'partially-available', 'jellyseerr_btn_request_more'],
    ['one there, one not asked for', { status: 4, seasons: rows(5, 1) }, 'partially-available', 'jellyseerr_btn_request_missing'],
    ['all there but the specials', { status: 5, seasons: [specials, ...rows(5, 5)] }, 'available', 'jellyseerr_btn_request_more'],
    ['deleted, and asked for again', { status: 7, seasons: rows(7, 7), requests: [asked] }, 'pending', 'jellyseerr_btn_pending'],
  ]) {
    const h = page(t), card = h.card({ id: 42, mediaType: 'tv', name: 'Show' });
    h.api.fetchTvShowDetails = async () => ({ id: 42, name: 'Show', externalIds: { tvdbId: 1 }, seasons: [{ seasonNumber: 1, episodeCount: 8, airDate: '2020-01-01' }] });
    (await open(h, 'season')).press(); await settle();
    h.api.fetchTvShowDetails = async () => ({ id: 42, name: 'Show', mediaInfo: { requests: [], ...mediaInfo }, seasons: [] });
    h.sent[0].resolve({ id: 1, status: mediaInfo.status === 3 ? 2 : 1 }); await settle();
    const badge = card.querySelector('.jellyseerr-status-badge');
    assert.deepEqual([badge.style.display, badge.classList[1], h.button(card).querySelector('span').textContent], ['flex', `status-${mark}`, button], name);
  }
});

test('after a request the mark and the button of a show say the same as on a page loaded again, whatever its seasons add up to', async t => {
  const rows = status => Object.entries(status).map(([seasonNumber, one]) => ({ seasonNumber: Number(seasonNumber), status: one }));
  for (const [name, { is4k = false, loaded = 4, now = 4, seasons }, mark, button] of [
    ['each season there in part, one asked for in 4K', { is4k: true, seasons: rows({ 1: 4, 2: 4 }) }, 'partially-available', 'jellyseerr_btn_request_missing'],
    ['only the specials there, one season of two asked for', { seasons: rows({ 0: 5, 1: 3, 2: 1 }) }, 'partially-available', 'jellyseerr_btn_request_missing'],
    ['all there but a season without episodes, which Seerr does not count', { is4k: true, loaded: 5, now: 5, seasons: rows({ 1: 5, 2: 1 }) }, 'available', 'jellyseerr_btn_available'],
    ['a season came since the page was loaded, the next asked for in 4K', { is4k: true, loaded: 3, seasons: rows({ 1: 5, 2: 1 }) }, 'partially-available', 'jellyseerr_btn_request_missing'],
  ]) {
    const h = page(t), show = status => h.card({ id: 42, mediaType: 'tv', name: 'Show', mediaInfo: { status } });
    const says = card => [card.querySelector('.jellyseerr-status-badge').classList[1], h.button(card).querySelector('span').textContent, h.button(card).disabled];
    const details = mediaInfo => async () => ({ id: 42, name: 'Show', mediaInfo, externalIds: { tvdbId: 1 }, seasons: [{ seasonNumber: 9, episodeCount: 8, airDate: '2020-01-01' }] });
    const card = show(loaded);
    h.api.fetchTvShowDetails = details({ status: loaded, seasons: [] });
    h.open.season = () => h.ui.showSeasonSelectionModal(42, 'tv', 'Show', null, is4k);
    (await open(h, 'season')).press(); await settle();
    h.api.fetchTvShowDetails = details({ status: now, status4k: is4k ? 3 : 1, requests: [], seasons });
    h.sent[0].resolve({ id: 1, status: 2 }); await settle();
    // (A search has no seasons, only Seerr's word for the show.)
    assert.deepEqual([says(card), says(show(now))], Array(2).fill([`status-${mark}`, button, now === 5]), name);
  }
});

test('a show that Seerr calls deleted has the bin, and one of which a season is asked for in 4K keeps its mark', async t => {
  const h = page(t), mark = card => card.querySelector('.jellyseerr-status-badge').classList[1];
  const deleted = seasons => h.card({ id: 1, mediaType: 'tv', name: 'Gone', mediaInfo: { status: 7, ...seasons } });
  for (const card of [deleted(), deleted({ seasons: [{ seasonNumber: 1, status: 7 }] })]) assert.deepEqual([mark(card), h.button(card).disabled], ['status-deleted', false]);
  const item = { id: 42, mediaType: 'tv', name: 'Show', mediaInfo: { status: 3 } }, card = h.card(item);
  const details = status4k => async () => ({ id: 42, name: 'Show', mediaInfo: { status: 3, status4k, requests: [], seasons: [{ seasonNumber: 1, status: 3, status4k }] }, externalIds: { tvdbId: 1 }, seasons: [{ seasonNumber: 1, episodeCount: 8, airDate: '2020-01-01' }] });
  h.api.fetchTvShowDetails = details(1);
  h.open.season = () => h.ui.showSeasonSelectionModal(42, 'tv', 'Show', null, true);
  (await open(h, 'season')).press(); await settle();
  h.api.fetchTvShowDetails = details(3);
  h.sent[0].resolve({ id: 1, status: 2 }); await settle();
  assert.equal(item.mediaInfo.status4k, 3);
  assert.equal(mark(card), 'status-requested');
});

test('a show of the library stays linked to it when the rest of its seasons is asked for', async t => {
  const h = page(t), seasons = [{ seasonNumber: 1, status: 5 }, { seasonNumber: 2, status: 3 }];
  const card = h.card({ id: 42, mediaType: 'tv', name: 'Show', mediaInfo: { status: 4, jellyfinMediaId: 'lib', seasons } });
  assert.equal(card.querySelector('.jellyseerr-more-info-link').getAttribute('href'), '#!/details?id=lib');
});

test('a show of which only the specials are in the library stays linked to it when a season is asked for, and one of which nothing is there has no link', async t => {
  const h = page(t), link = (special, season) => h.card({ id: 42, mediaType: 'tv', name: 'Show', mediaInfo: { status: 4, jellyfinMediaId: 'lib', seasons: [{ seasonNumber: 0, status: special }, { seasonNumber: 1, status: season }] } })
    .querySelector('.jellyseerr-more-info-link').getAttribute('href');
  assert.deepEqual([link(5, 3), link(4, 1), link(1, 3)], ['#!/details?id=lib', '#!/details?id=lib', '#']);
});

test('a refused show opens again with its TVDB match too, also when another title was asked for since', async t => {
  const h = page(t);
  h.api.fetchTvShowDetails = async id => ({ id, name: 'Show', externalIds: {}, seasons: [{ seasonNumber: 1, episodeCount: 8, airDate: '2020-01-01' }] });
  h.api.fetchSonarrLookup = async () => [{ tvdbId: 77, title: 'Show' }];
  const first = await open(h, 'season');
  first.dialog.querySelector('#jellyseerr-tvdb-id').value = '77'; first.press(); await settle();
  h.sent[0].reject(REFUSED); await settle();
  void h.ui.showSeasonSelectionModal(43, 'tv', 'Other', null); await advance(200);
  const other = h.dialogs().at(-1);
  other.querySelector('#jellyseerr-tvdb-id').value = '5'; other.querySelector('.jellyseerr-modal-button-primary').click(); await settle();
  const again = (await open(h, 'season')).dialog;
  assert.equal(again.querySelector('#jellyseerr-tvdb-id').value, '77');
  assert.equal(again.querySelector('.jellyseerr-tvdb-match-row').classList.contains('selected'), true);
});

test('the focus of a pressed Request button goes to its card, not to the top of the page', async t => {
  const h = page(t), card = h.card(film(1));
  h.button(card).focus(); h.button(card).click();
  assert.equal(h.document.activeElement, card.querySelector('.jellyseerr-poster-image'));
});

for (const kind of ['movie', 'season']) test(`${kind}: after a refusal the focus is on the card its window was opened from, also when the request limit opens a dialog`, async t => {
  for (const [message, limit] of [['Seerr says no', false], ['Movie Quota exceeded.', true]]) {
    const h = page(t, { config: { JellyseerrShowAdvanced: kind === 'movie', JellyseerrShowQuotaInfo: true } }), { toast } = h.JE;
    delete h.JE.core.ui;
    h.load('core/ui-kit.js'); // (the real one gives the focus back)
    h.JE.toast = toast;
    const atDialog = [];
    h.window.Dashboard = { alert: () => atDialog.push(h.document.activeElement) };
    const card = h.card(kind === 'movie' ? film(7) : { id: 42, mediaType: 'tv', name: 'Show' }), button = h.button(card), poster = card.querySelector('.jellyseerr-poster-image');
    disablingBlurs(button);
    button.focus();
    const { press, closed } = await open(h, kind);
    press();
    assert.equal(closed(), true);
    await settle();
    assert.equal(h.document.activeElement, poster);
    h.sent[0].reject({ status: 403, responseJSON: { message } }); await settle();
    assert.equal(button.disabled, false);
    assert.equal(h.document.activeElement, poster);
    assert.deepEqual(h.toasts, limit ? [] : ['jellyseerr_not_requested Seerr says no']);
    assert.deepEqual(atDialog, limit ? [poster] : [], 'Jellyfin\'s dialog gives the focus back to what had it when it opened');
  }
});

test('of two refused seasons one is ticked again once only one season may be requested at a time', async t => {
  const h = page(t);
  h.card({ id: 42, mediaType: 'tv', name: 'Show' }, false);
  h.api.fetchRequestSettings = async () => ({ partialRequestsEnabled: true, enableSpecialEpisodes: false });
  h.api.fetchTvShowDetails = async () => ({ id: 42, name: 'Show', externalIds: { tvdbId: 1 }, seasons: [1, 2, 3].map(seasonNumber => ({ seasonNumber, episodeCount: 8, airDate: '2020-01-01' })) });
  const boxes = ({ dialog }) => [...dialog.querySelectorAll('.jellyseerr-season-item .jellyseerr-season-checkbox')];
  const first = await open(h, 'season');
  boxes(first)[0].checked = boxes(first)[1].checked = true;
  first.press(); await settle();
  h.sent[0].reject(REFUSED); await settle();
  h.JE.pluginConfig.JellyseerrSingleSeasonRequestOnly = true;
  const again = await open(h, 'season');
  again.press(); await settle();
  assert.ok((h.sent[1]?.body.seasons ?? []).length <= 1, `sent: ${JSON.stringify(h.sent[1]?.body.seasons)}`);
});
