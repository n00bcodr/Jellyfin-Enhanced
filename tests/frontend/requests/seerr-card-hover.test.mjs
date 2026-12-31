import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';

// BUG-019: Gecko delivers mouseenter only to a page that had a mouseenter listener before the pointer
// moved. The card row is bound during the first move's mouseover, so in Firefox no mouseenter follows:
// the overview must come from the mouseover/mouseout pair alone.
test('BUG-019: the hover overview follows mouseover and mouseout, with no mouseenter at all', t => {
  const h = createHarness({ JE: {
    t: key => key, escapeHtml: value => String(value),
    jellyseerrAPI: { resolveJellyseerrBaseUrl: () => 'http://seerr:5055' },
    cdn: { url: path => `/cdn/${path}`, selfhst: path => `/selfhst/${path}` }
  } });
  t.after(() => h.close());
  for (const file of ['core/ui-kit.js', 'jellyseerr/seerr-status.js', 'jellyseerr/ui/ui-icons.js', 'jellyseerr/ui/ui-badges.js', 'jellyseerr/ui/ui-cards.js']) h.load(file);
  const card = h.JE.jellyseerrUI.createJellyseerrCard({ id: 603, mediaType: 'movie', title: 'The Matrix', overview: 'Neo' }, true, true);
  const row = h.document.createElement('div');
  row.append(card);
  h.document.body.append(row);
  const outside = h.document.createElement('div');
  h.document.body.append(outside);
  const poster = card.querySelector('.cardScalable');
  const inner = poster.querySelector('.cardImageContainer') ?? poster.firstElementChild;
  const move = (type, target, relatedTarget) => target.dispatchEvent(new h.window.MouseEvent(type, { bubbles: true, relatedTarget }));
  move('mouseover', inner, outside);
  assert.ok(card.querySelector('.jellyseerr-overview'), 'entering the poster shows the overview');
  // Moving between the poster's own parts is not leaving it.
  move('mouseout', inner, poster);
  move('mouseover', poster, inner);
  assert.ok(card.querySelector('.jellyseerr-overview'));
  move('mouseout', poster, outside);
  assert.equal(card.querySelector('.jellyseerr-overview'), null);
});

// The hide button hands Hidden Content a plain title: it is shown as text and stored as given.
test('hiding a Seerr card stores its plain title, not HTML-escaped text', t => {
  const hidden = [];
  const h = createHarness({ JE: {
    t: key => key, escapeHtml: value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[c]),
    jellyseerrAPI: { resolveJellyseerrBaseUrl: () => 'http://seerr:5055' },
    cdn: { url: path => `/cdn/${path}`, selfhst: path => `/selfhst/${path}` },
    hiddenContent: { getSettings: () => ({ enabled: true }), isHiddenByTmdbId: () => false, confirmAndHide: item => hidden.push(item) }
  } });
  t.after(() => h.close());
  for (const file of ['core/ui-kit.js', 'jellyseerr/seerr-status.js', 'jellyseerr/ui/ui-icons.js', 'jellyseerr/ui/ui-badges.js', 'jellyseerr/ui/ui-cards.js']) h.load(file);
  const card = h.JE.jellyseerrUI.createJellyseerrCard({ id: 61923, mediaType: 'tv', name: "Tom & Jerry's Lab Day" }, true, true);
  h.document.body.append(card);
  card.querySelector('.je-hide-btn').click();
  assert.equal(hidden.length, 1);
  assert.equal(hidden[0].name, "Tom & Jerry's Lab Day");
});

// A phone shows the button only once the card has been touched; its place is the poster's upper corner.
test('a finger on the corner of a poster opens the poster, not "Hide this?" from a button that is not shown', t => {
  const hidden = [];
  const h = createHarness(cardHost({ hiddenContent: { getSettings: () => ({ enabled: true }), isHiddenByTmdbId: () => false, confirmAndHide: item => hidden.push(item) } }));
  t.after(() => h.close());
  for (const file of CARD_SCRIPTS.slice(0, 5)) h.load(file);
  let touch = true; h.window.matchMedia = query => ({ matches: touch && query === '(hover: none)', addEventListener() {}, removeEventListener() {} });
  const card = h.JE.jellyseerrUI.createJellyseerrCard({ id: 603, mediaType: 'movie', title: 'The Matrix', overview: 'Neo' }, true, true), button = card.querySelector('.je-hide-btn');
  h.document.body.append(card);
  const tap = (opacity, detail = 1) => { button.style.opacity = opacity; button.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true, detail })); };
  tap('0.04'); assert.equal(hidden.length, 0); assert.ok(card.querySelector('.jellyseerr-overview'), 'as a tap on the poster');
  tap('1'); assert.equal(hidden.length, 1, 'once it is shown it works');
  tap('0', 0); assert.equal(hidden.length, 2, 'a key or a screen reader means it');
  touch = false; tap('0.04'); assert.equal(hidden.length, 3, 'a mouse was on it before it pressed');
});

const cardHost = extra => ({ JE: {
  t: key => key, escapeHtml: value => String(value ?? ''), pluginConfig: { JellyseerrEnable4KRequests: true },
  jellyseerrAPI: { resolveJellyseerrBaseUrl: () => 'http://seerr:5055' },
  cdn: { url: path => `/cdn/${path}`, selfhst: path => `/selfhst/${path}` }, ...extra
} });
const CARD_SCRIPTS = ['core/ui-kit.js', 'jellyseerr/seerr-status.js', 'jellyseerr/ui/ui-icons.js', 'jellyseerr/ui/ui-badges.js', 'jellyseerr/ui/ui-cards.js', 'jellyseerr/ui/ui-buttons.js', 'jellyseerr/ui/ui-results.js'];

for (const is4k of [false, true]) test(`a movie requested elsewhere is still requested when its card is hovered again (is4k=${is4k})`, t => {
  const h = createHarness(cardHost());
  t.after(() => h.close());
  for (const file of CARD_SCRIPTS) h.load(file);
  const row = h.document.createElement('div'), outside = h.document.createElement('div');
  const card = h.JE.jellyseerrUI.createJellyseerrCard({ id: 603, mediaType: 'movie', title: 'The Matrix' }, true, true);
  // A series can carry the same number.
  const series = h.JE.jellyseerrUI.createJellyseerrCard({ id: 603, mediaType: 'tv', name: 'Other' }, true, true);
  row.append(card, series);
  h.document.body.append(row, outside);
  const hover = (target, type, relatedTarget) => target.querySelector('.cardScalable').dispatchEvent(new h.window.MouseEvent(type, { bubbles: true, relatedTarget }));
  hover(card, 'mouseover', outside);
  // As the request API announces a request made in a dialog or in More Info.
  h.document.dispatchEvent(new h.window.CustomEvent('jellyseerr-media-requested', { detail: { tmdbId: '603', mediaType: 'movie', is4k } }));
  hover(card, 'mouseout', outside);
  hover(card, 'mouseover', outside);
  assert.equal(card.querySelector('.jellyseerr-split-main').disabled, !is4k);
  assert.equal(card.querySelector('.jellyseerr-split-arrow').classList.contains('jellyseerr-4k-pending'), is4k);
  hover(series, 'mouseover', outside);
  assert.equal(series.querySelector('.jellyseerr-request-button').disabled, false);
});

test('a collection card has no hide button; a movie and a series card do', t => {
  const h = createHarness(cardHost({ hiddenContent: { getSettings: () => ({ enabled: true }), isHiddenByTmdbId: () => false } }));
  t.after(() => h.close());
  for (const file of CARD_SCRIPTS) h.load(file);
  const hideButton = mediaType => h.JE.jellyseerrUI.createJellyseerrCard({ id: 10, mediaType, title: 'Ten', name: 'Ten' }, true, true).querySelector('.je-hide-btn');
  assert.deepEqual(['movie', 'tv', 'collection'].map(type => !!hideButton(type)), [true, true, false]);
});
