import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';

// The 4K popup is attached to document.body, outside the card, so the click handler
// must get the title and the item (backdrop) from what the popup was opened for (#1158).
function setup(t, { advanced = true, requestMedia = async () => ({}) } = {}) {
  const modals = [];
  const stub = () => {};
  const h = createHarness({ JE: {
    t: key => key,
    escapeHtml: value => String(value),
    pluginConfig: { JellyseerrEnabled: true, JellyseerrShowSearchResults: true, JellyseerrEnable4KRequests: true },
    toast: stub,
    helpers: { onBodyMutation: stub },
    jellyseerrAPI: {
      checkUserStatus: async () => ({ active: false }), search: async () => ({ results: [] }),
      requestMedia: (...args) => requestMedia(...args), shouldShowAdvanced: () => advanced,
    },
    jellyseerrUI: {
      addMainStyles: stub, addSeasonModalStyles: stub, updateJellyseerrIcon: stub, renderJellyseerrResults: stub,
      showMovieRequestModal: (...args) => modals.push(args), showSeasonSelectionModal: stub,
      showCollectionRequestModal: stub, hideHoverPopover: stub, toggleHoverPopoverLock: stub,
      updateJellyseerrResults: stub, createJellyseerrCard: stub, clearInjectedSearchResults: stub,
    },
    cdn: { url: path => `/cdn/${path}`, selfhst: path => `/selfhst/${path}` },
  } });
  t.after(() => h.close());
  for (const file of ['core/ui-kit.js', 'jellyseerr/seerr-status.js', 'jellyseerr/ui/ui-icons.js']) h.load(file);
  // ui-icons.js replaces jellyseerrUI's internals; keep the stubs for the handler under test.
  const ui = h.JE.jellyseerrUI;
  const keep = { ...ui };
  h.load('jellyseerr/ui/ui-popover.js');
  h.load('jellyseerr/ui/ui-buttons.js');
  Object.assign(h.JE.jellyseerrUI, keep);
  h.load('jellyseerr/jellyseerr.js');
  h.JE.initializeJellyseerrScript();
  return { h, modals };
}

test('the 4K movie modal gets the title and item even when the card overview is gone', t => {
  const { h, modals } = setup(t);
  const { document } = h;
  const item = { id: 42, mediaType: 'movie', title: 'The Hunger Games', backdropPath: '/b.jpg', mediaInfo: { status: 1 } };
  const card = document.createElement('div');
  card.className = 'jellyseerr-card';
  card.innerHTML = '<div class="cardText-first"><bdi>The Hunger Games</bdi></div><div class="jellyseerr-button-group"></div>';
  document.body.appendChild(card);
  // Desktop: the overview (and the request button in it) is already removed by mouseleave.
  h.JE.internals.jellyseerrUi.show4KPopup(card.querySelector('.jellyseerr-button-group'), item);
  document.querySelector('.jellyseerr-4k-popup-item').click();
  assert.equal(modals.length, 1);
  const [tmdbId, title, searchItem, is4k] = modals[0];
  assert.equal(String(tmdbId), '42');
  assert.equal(title, 'The Hunger Games');
  assert.equal(searchItem.backdropPath, '/b.jpg');
  assert.equal(is4k, true);
});

test('clicking outside closes the 4K popup and forgets it', t => {
  const { h } = setup(t);
  const group = h.document.createElement('div');
  group.className = 'jellyseerr-button-group';
  h.document.body.appendChild(group);
  h.JE.internals.jellyseerrUi.show4KPopup(group, { id: 1, mediaType: 'movie' });
  assert.ok(h.document.querySelector('.jellyseerr-4k-popup'));
  h.document.body.click();
  assert.equal(h.document.querySelector('.jellyseerr-4k-popup'), null);
  assert.equal(h.JE.internals.jellyseerrUi.state.active4KPopup, null);
});

test('the arrow opens the popup, closes it on a second click and reopens it after a pick', t => {
  const { h, modals } = setup(t);
  const { document } = h;
  const card = document.createElement('div');
  card.className = 'jellyseerr-card';
  card.innerHTML = '<div class="cardText-first"><bdi>Heat</bdi></div><button class="jellyseerr-request-button"></button>';
  document.body.appendChild(card);
  const item = { id: 7, mediaType: 'movie', title: 'Heat', mediaInfo: { status: 1 } };
  h.JE.internals.jellyseerrUi.configureRequestButton(card.querySelector('.jellyseerr-request-button'), item, true, true);
  const arrow = () => card.querySelector('[data-toggle4k]');
  const popups = () => document.querySelectorAll('.jellyseerr-4k-popup').length;

  arrow().click();
  assert.equal(popups(), 1);
  arrow().click();
  assert.equal(popups(), 0, 'second click closes it');

  arrow().click();
  document.querySelector('.jellyseerr-4k-popup-item').click();
  assert.equal(modals.length, 1);
  assert.equal(popups(), 0, 'picking closes it');
  arrow().click();
  assert.equal(popups(), 1, 'the next click opens it again');
});

test('a late 4K request finishing does not close another card\'s popup', async t => {
  let finish;
  const { h } = setup(t, { advanced: false, requestMedia: () => new Promise(res => { finish = res; }) });
  const { document } = h;
  const ui = h.JE.internals.jellyseerrUi;
  const mk = id => { const g = document.createElement('div'); g.className = 'jellyseerr-button-group'; document.body.appendChild(g); return [g, { id, mediaType: 'movie', title: 'T' + id }]; };
  const [a, itemA] = mk(1); const [b, itemB] = mk(2);
  ui.show4KPopup(a, itemA);
  document.querySelector('.jellyseerr-4k-popup-item').click();   // request for A is now in flight
  ui.show4KPopup(b, itemB);                                       // popup for A is replaced by B's
  const popupB = document.querySelector('.jellyseerr-4k-popup');
  finish({});
  await new Promise(r => setTimeout(r, 0));
  assert.equal(document.querySelector('.jellyseerr-4k-popup'), popupB, "B's popup stays open");
});

test('scrolling closes the fixed-position 4K popup', t => {
  const { h } = setup(t);
  const group = h.document.createElement('div');
  group.className = 'jellyseerr-button-group';
  h.document.body.appendChild(group);
  h.JE.internals.jellyseerrUi.show4KPopup(group, { id: 1, mediaType: 'movie' });
  const popup = h.document.querySelector('.jellyseerr-4k-popup');
  assert.ok(popup);
  group.getBoundingClientRect = () => ({ left: 10, bottom: 96, width: 50 });
  h.document.dispatchEvent(new h.window.Event('scroll'));
  assert.equal(h.document.querySelector('.jellyseerr-4k-popup'), popup, 'a scroll as it opens leaves it');
  assert.equal(popup.style.top, '100px', 'and puts it back under its button');
  // This tree keeps the opening time with the popup's source, not on the element (upstream sets popup.jeOpenedAt).
  h.JE.internals.jellyseerrUi.fourKSources.get(popup).openedAt -= 1000;
  h.document.dispatchEvent(new h.window.Event('scroll'));
  assert.equal(h.document.querySelector('.jellyseerr-4k-popup'), null);
  assert.equal(h.JE.internals.jellyseerrUi.state.active4KPopup, null);
});

test('a direct 4K request marks the card item as requested and closes the popup', async t => {
  const calls = [];
  const { h } = setup(t, { advanced: false, requestMedia: async (...args) => { calls.push(args); return {}; } });
  const { document } = h;
  const group = document.createElement('div');
  group.className = 'jellyseerr-button-group';
  document.body.appendChild(group);
  const item = { id: 11, mediaType: 'movie', title: 'Heat' };
  h.JE.internals.jellyseerrUi.show4KPopup(group, item);
  document.querySelector('.jellyseerr-4k-popup-item').click();
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(calls.map(c => [String(c[0]), c[1], c[3]]), [['11', 'movie', true]]);
  assert.equal(item.mediaInfo.status4k, 3);
  assert.equal(document.querySelector('.jellyseerr-4k-popup'), null);
});

test('a 4K request closes the popup with the press, and says it when Seerr refuses it', async t => {
  const toasts = [];
  const { h } = setup(t, { advanced: false, requestMedia: async () => { throw { status: 403, responseJSON: { message: 'You do not have permission to make 4K movie requests.' } }; } });
  const { document } = h;
  const group = document.createElement('div');
  group.className = 'jellyseerr-button-group';
  document.body.appendChild(group);
  h.JE.toast = text => toasts.push(text);
  const popup = () => document.querySelector('.jellyseerr-4k-popup');
  const item = { id: 12, mediaType: 'movie', title: 'Heat' };
  h.JE.internals.jellyseerrUi.show4KPopup(group, item);
  popup().querySelector('.jellyseerr-4k-popup-item').click();
  assert.equal(popup(), null, 'with the press');
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(toasts, ['jellyseerr_not_requested You do not have permission to make 4K movie requests.']);
  assert.equal(item.mediaInfo?.status4k, undefined);
  h.JE.internals.jellyseerrUi.show4KPopup(group, item);
  assert.equal(popup().querySelector('.jellyseerr-4k-popup-item').disabled, false, 'it can be asked for again');
});
