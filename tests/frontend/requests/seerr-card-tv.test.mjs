import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';

function setup(t, { tv, modal, moreInfo = true, item = {}, config = {} }) {
  const opened = [];
  const h = createHarness({ JE: {
    t: key => key, escapeHtml: value => String(value),
    pluginConfig: { JellyseerrUseMoreInfoModal: modal, ...config },
    jellyseerrAPI: { resolveJellyseerrBaseUrl: () => 'http://seerr:5055' },
    ...(moreInfo && { jellyseerrMoreInfo: { open: (...args) => opened.push(args) } }),
    cdn: { url: path => `/cdn/${path}`, selfhst: path => `/selfhst/${path}` }
  } });
  t.after(() => h.close());
  if (tv) h.document.documentElement.classList.add('layout-tv');
  for (const file of ['core/ui-kit.js', 'jellyseerr/seerr-status.js', 'jellyseerr/ui/ui-icons.js', 'jellyseerr/ui/ui-badges.js', 'jellyseerr/ui/ui-cards.js']) h.load(file);
  const card = h.JE.jellyseerrUI.createJellyseerrCard({ id: 603, mediaType: 'movie', title: 'The Matrix', overview: 'Neo', ...item }, true, true);
  h.document.body.appendChild(card);
  return { h, card, opened };
}

test('the poster is reachable by remote navigation', t => {
  const { card } = setup(t, { tv: false, modal: false });
  assert.ok(card.querySelector('.jellyseerr-poster-image').classList.contains('focusable'));
});

test('TV layout never links the title out to Seerr', t => {
  const { card } = setup(t, { tv: true, modal: false });
  const link = card.querySelector('.jellyseerr-more-info-link');
  assert.equal(link.getAttribute('href'), '#');
  assert.equal(link.getAttribute('target'), null);
});

test('other layouts keep the external Seerr link when the modal is off', t => {
  const { card } = setup(t, { tv: false, modal: false });
  const link = card.querySelector('.jellyseerr-more-info-link');
  assert.equal(link.getAttribute('href'), 'http://seerr:5055/movie/603');
  assert.equal(link.getAttribute('target'), '_blank');
});


function keydown(h, target, init) {
  const event = new h.window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

test("TV layout without More Info: a remote's Back closes the poster overview and returns to the poster", t => {
  const { h, card } = setup(t, { tv: true, modal: true, moreInfo: false });
  h.load('jellyseerr/ui/ui-buttons.js'); // configures the overview's request button
  const poster = card.querySelector('.jellyseerr-poster-image');
  poster.focus();
  keydown(h, poster, { key: 'Enter' });
  assert.ok(card.querySelector('.jellyseerr-overview'));
  assert.equal(keydown(h, card.querySelector('.jellyseerr-request-button'), { key: 'Unidentified', keyCode: 10009 }).defaultPrevented, true);
  assert.equal(card.querySelector('.jellyseerr-overview'), null);
  assert.equal(h.document.activeElement, poster);
});

test('Back is left alone with an overview a pointer opened', t => {
  const { h, card } = setup(t, { tv: true, modal: true, moreInfo: false });
  h.load('jellyseerr/ui/ui-buttons.js');
  const poster = card.querySelector('.jellyseerr-poster-image');
  const scalable = card.querySelector('.cardScalable');
  scalable.dispatchEvent(new h.window.MouseEvent('mouseover', { bubbles: true }));
  scalable.dispatchEvent(new h.window.MouseEvent('mouseenter', { bubbles: false }));
  assert.ok(card.querySelector('.jellyseerr-overview'));
  poster.focus();
  assert.equal(keydown(h, poster, { key: 'Unidentified', keyCode: 10009 }).defaultPrevented, false);
});

test('TV layout: OK on a poster opens More Info, and the title is not a separate remote stop', t => {
  const { h, card, opened } = setup(t, { tv: true, modal: true });
  const poster = card.querySelector('.jellyseerr-poster-image');
  poster.focus();
  keydown(h, poster, { key: 'Enter' });
  assert.deepEqual(opened.map(([id, type, known]) => [id, type, known?.id]), [[603, 'movie', 603]]);
  assert.equal(card.querySelector('.jellyseerr-overview'), null);
  assert.equal(card.querySelector('.jellyseerr-more-info-link').getAttribute('tabindex'), '-1');
});

test('an available title opens in Jellyfin only where this user has it, and in More Info otherwise', t => {
  const open = mediaInfo => {
    const { h, card, opened } = setup(t, { tv: false, modal: true, item: { mediaInfo: { status: 5, ...mediaInfo } }, config: { JellyseerrAvailablePosterLinksToJellyfin: true } });
    const href = card.querySelector('.jellyseerr-more-info-link').getAttribute('href');
    const badge = card.querySelector('.jellyseerr-status-badge').className;
    card.querySelector('.jellyseerr-poster-image').dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    return { href, badge, opened: opened.length, inLibrary: card.classList.contains('jellyseerr-card-in-library') };
  };
  const mine = open({ jellyfinMediaId: 'hd' });
  assert.deepEqual([mine.href, mine.opened, mine.inLibrary], ['#!/details?id=hd', 0, true]);
  const hidden = open({ jellyfinMediaId: 'hd', jellyfinMediaIdHidden: true });
  assert.deepEqual([hidden.href, hidden.opened, hidden.inLibrary], ['#', 1, false]);
  assert.equal(hidden.badge, mine.badge, 'it is still available');
  assert.equal(open({ jellyfinMediaId: 'hd', jellyfinMediaIdHidden: true, jellyfinMediaId4k: 'uhd' }).href, '#!/details?id=uhd');
});

test("a title of the library is loaded anew from its Seerr card, by the poster and by the title, also when Jellyfin's router still stands at it", t => {
  const { h, card } = setup(t, { tv: false, modal: true, item: { mediaInfo: { status: 5, jellyfinMediaId: 'film' } }, config: { JellyseerrAvailablePosterLinksToJellyfin: true } });
  const opened = [], page = h.window.Emby = { Page: { show: path => opened.push(path.replace('!', '')), showItem: id => opened.push(id) } };
  const poster = card.querySelector('.jellyseerr-poster-image'), title = card.querySelector('.jellyseerr-more-info-link');
  // What Jellyfin's own link button does with a press. (With `true`: Chromium before 89 runs the listeners of the pressed element in their order.)
  title.addEventListener('click', event => { event.preventDefault(); page.Page.show(title.getAttribute('href')); }, true);
  const press = (element, lastPath) => {
    page.Page.lastPath = lastPath; h.window.location.hash = '#/recommendations';
    element.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    return [opened.splice(0), h.window.location.hash];
  };
  // Recommendations was opened from the menu over the film's page: the router was not told, and would load nothing.
  assert.deepEqual(press(poster, '/details?id=film&serverId=s'), [[], '#!/details?id=film&serverId=s'], 'Jellyfin sends this address on and loads the page');
  assert.deepEqual(press(title, '/details?id=film'), [[], '#!/details?id=film']);
  assert.deepEqual([press(poster, '/recommendations'), press(title, '/recommendations')], [[['film'], '#/recommendations'], [['#/details?id=film'], '#/recommendations']]);
});

test('what closes at a press beside it hears of a press on the title of a library card', t => {
  const { h, card } = setup(t, { tv: false, modal: true, item: { mediaInfo: { status: 5, jellyfinMediaId: 'film' } } });
  h.window.Emby = { Page: { show() {}, showItem() {}, lastPath: '/recommendations' } };
  let heard = 0; h.document.addEventListener('click', event => { heard++; event.preventDefault(); });
  card.querySelector('.jellyseerr-more-info-link').click();
  assert.equal(heard, 1);
});

test('a screen reader gets the poster as a button with the title and what Seerr has of it', t => {
  const poster = card => card.querySelector('.jellyseerr-poster-image');
  const wanted = poster(setup(t, { tv: false, modal: false }).card);
  assert.equal(wanted.getAttribute('role'), 'button');
  assert.match(wanted.getAttribute('aria-label'), /^The Matrix/);
  assert.equal(poster(setup(t, { tv: false, modal: false, item: { mediaInfo: { status: 5 } } }).card).getAttribute('aria-label'), 'The Matrix, jellyseerr_btn_available');
});
