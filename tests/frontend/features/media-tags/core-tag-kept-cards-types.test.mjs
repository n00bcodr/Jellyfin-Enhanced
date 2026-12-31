import test from 'node:test';
import assert from 'node:assert/strict';
import { card, idOf, tagPage } from '../../helpers/tag-page.mjs';

// The tag types that draw from more than an item's entry, when a card's finished tags are put into the card of a page
// built anew (pipeline/kept-cards.ts): what they draw from besides may have changed meanwhile. The real renderers,
// pipeline and layout run.

const FILES = { quality: ['Quality', 'qualitytags'], rating: ['Rating', 'ratingtags'], status: ['Status', 'statustags'] };
const DAY = 24 * 60 * 60 * 1000, NOW = Date.UTC(2026, 9, 30);
const pageOf = (id, cards) => `<div class="page" id="${id}"><div class="itemsContainer">${cards}</div></div>`;

/** Home with one card of `item` drawn by `type`; away() opens another page, home() goes back. */
async function drawnCard(t, type, item, { config = {}, server = {}, before = () => {}, kind = card('one', undefined, { type: item.Type }) } = {}) {
  const page = await tagPage(t, '', { library: { one: item }, server, settings: { qualityTagsEnabled: false, [`${type}TagsEnabled`]: true, qualityTagsPreferredAudioLanguage: 'none' }, config });
  Object.assign(page.JE, { t: key => key, _cacheManager: { register() {}, markDirty() {} } });
  Object.assign(page.JE.helpers, { addCSS() {} });
  page.time = NOW;
  page.window.Date.now = () => page.time;
  for (const file of ['core/ui-kit.js', 'core/media-language.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'tags/tag-layout-styles.js', 'tags/rating-sources.js', 'tags/status-vocabulary.js']) page.load(file);
  before(page);
  page.load(`tags/${FILES[type][1]}.js`);
  page.JE[`initialize${FILES[type][0]}Tags`]();
  const show = async (id, cards) => {
    await page.navigate(`#/${id}`);
    page.document.querySelector('.page')?.remove();
    await page.add(pageOf(id, cards));
  };
  const settle = async () => { for (let i = 0; i < 3; i++) { await page.answerAll(); await page.rest(); } };
  Object.assign(page, { settle, host: () => page.document.querySelector('.je-tag-host'),
    chips: () => [...page.document.querySelectorAll(`.je-tag-slot [data-je-group="${type}"] > *`)].map(el => el.dataset.quality || el.textContent),
    away: () => show('moviesPage', ''), home: () => show('indexPage', kind) });
  await page.home();
  await settle();
  page.first = page.host();
  return page;
}

test('quality tags: another version picked on the item\'s page is what its card shows on going back', async t => {
  const source = (Id, Height) => ({ Id, MediaStreams: [{ Type: 'Video', Height, Codec: 'hevc' }] });
  const page = await drawnCard(t, 'quality', { StreamData: { Sources: [source('a', 2160), source('b', 1080)], Streams: source('a', 2160).MediaStreams } });
  const before = page.chips();
  assert.equal(before.includes('4K'), true, String(before));
  await page.away();
  await page.home();
  assert.deepEqual([page.host() === page.first, page.chips()], [true, before]);
  // The item's page, with Jellyfin's version picker.
  await page.away();
  await page.navigate(`#/details?id=${idOf('one')}`);
  await page.add('<select class="selectSource"><option value="a">a</option><option value="b">b</option></select>');
  const picker = page.document.querySelector('.selectSource');
  picker.value = 'b';
  picker.dispatchEvent(new page.window.Event('change', { bubbles: true }));
  await page.home();
  await page.settle();
  assert.deepEqual([page.chips().includes('4K'), page.chips().includes('1080p')], [false, true]);
});

for (const [where, hover] of [['', true], [', on a phone and a TV', false]]) test(`rating tags: what Spoiler Guard withholds by now does not come back, and what it no longer withholds is there${where}`, async t => {
  const guarded = new Set(), guard = { isEnabledFor: id => guarded.has(id), isLoadOk: () => true, isLoaded: () => true };
  const page = await drawnCard(t, 'rating', { Type: 'Series', CommunityRating: 8.4 }, { config: { SpoilerBlurEnabled: true }, before: ({ JE }) => { JE.spoilerBlur = guard; }, kind: card('one', undefined, { type: 'Series', hover }) });
  assert.match(page.chips().join(), /8\.4/);
  await page.away();
  await page.home();
  assert.equal(page.host(), page.first);
  await page.away();
  guarded.add(idOf('one'));
  await page.home();
  assert.deepEqual(page.chips(), []);
  await page.away();
  guarded.clear();
  await page.home();
  assert.match(page.chips().join(), /8\.4/);
});

test('status tags: a badge that ran out is gone on going back, one that has not is not drawn again', async t => {
  const page = await drawnCard(t, 'status', { DateCreated: NOW - DAY, PremiereDate: NOW - 900 * DAY });
  const [badge] = page.document.querySelectorAll('.status-tag');
  assert.ok(badge);
  await page.away();
  await page.home();
  assert.deepEqual([...page.document.querySelectorAll('.status-tag')], [badge]);
  await page.away();
  page.time += 100 * DAY;
  await page.home();
  assert.equal(page.document.querySelectorAll('.status-tag').length, 0);
});

test('the painted backdrop of a status tag is given up with the old card and taken up again in the new one', async t => {
  const calls = [];
  const page = await drawnCard(t, 'status', { DateCreated: NOW - DAY, PremiereDate: NOW - 900 * DAY }, { before: ({ JE }) => {
    JE.statusTagBackdrop = { track: () => calls.push('track'), release: host => calls.push(`release ${host.isConnected}`), resume: host => calls.push(`resume ${host.isConnected}`), releasedBack: () => false };
  } });
  calls.length = 0;
  await page.away();
  await page.home();
  assert.deepEqual(calls, ['release false', 'resume true']);
});

// The page holds what the server said of 3,000 titles, the ones asked for last. A card from before stays on the page.
const NOTHING_NEW = async page => {
  page.library.one = { ...page.library.one, LatestEpisodeAdded: NOW - 300 * DAY };
  await page.scrollTo(5000); await page.scrollTo(0); await page.settle();
};
const SAME = async page => {
  page.library.one = { ...page.library.one };
  page.first = page.document.querySelector('.status-tag');
  await page.scrollTo(5000); await page.scrollTo(0); await page.settle();
  assert.equal(page.requests.at(-1).ids.includes('one'), true, 'asked for again');
  assert.equal(page.document.querySelector('.status-tag'), page.first, 'the very element that was there');
};
const TOUCH = card('one', undefined, { type: 'Series', hover: false }), FAR_DOWN = card('one', [0, 9000, 180, 200], { type: 'Series' });
const LIST_ROW = `<div class="listItem listItem-largeImage" data-id="${idOf('one')}" data-type="Series"><div class="listItemImage listItemImage-large" data-rect="0,0,180,200"></div></div>`;
const THREE_THOUSAND = Array.from({ length: 3000 }, (_, i) => `f${i}`);
const THREE_THOUSAND_HTML = THREE_THOUSAND.map(label => card(label)).join('');
/** Hidden Content hid it when the page was built, and shows it now. */
const SHOWN = async page => { page.document.querySelector('.card').classList.remove('je-hidden'); await page.settle(); };
for (const [what, change, tag, { kind, second = '', first = () => {} } = {}] of [
  ['its series is marked watched', ({ document }) => {
    document.querySelector('.cardScalable').insertAdjacentHTML('beforeend', '<div class="playedIndicator indicator"></div>');
  }, []],
  ['its series has no new episode by now', NOTHING_NEW, []],
  ['its series has no new episode by now, on a phone or a TV', NOTHING_NEW, [], { kind: TOUCH }],
  ['its series has no new episode by now, and has a second card far down', NOTHING_NEW, [], { second: FAR_DOWN }],
  ['its series has no new episode by now, in a list with large images', NOTHING_NEW, [], { kind: LIST_ROW }],
  ['its series has no new episode by now, and Hidden Content had hidden it', NOTHING_NEW, [], { kind: card('one', undefined, { type: 'Series', cls: 'je-hidden' }), first: SHOWN }],
  ['nothing is new when it comes near the screen again', SAME, ['status_tag_new_episode']],
  ['nothing is new when it comes near the screen again, on a phone or a TV', SAME, ['status_tag_new_episode'], { kind: TOUCH }],
]) test(`status tags: the first card of a page after 3,000 more titles, and ${what}`, async t => {
  const page = await drawnCard(t, 'status', { Type: 'Series', DateCreated: NOW - 400 * DAY, PremiereDate: NOW - 900 * DAY, LatestEpisodeAdded: NOW - DAY }, { kind });
  await first(page);
  assert.deepEqual(page.chips(), ['status_tag_new_episode']);
  for (const label of THREE_THOUSAND) page.library[label] = {};
  const container = page.document.querySelector('.itemsContainer');
  if (second) await page.add(second, container);
  await page.add(THREE_THOUSAND_HTML, container);
  await page.settle();
  assert.equal(new Set(page.requests.flatMap(({ ids }) => ids)).size, 3001);
  await change(page);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(page.chips(), tag);
});
