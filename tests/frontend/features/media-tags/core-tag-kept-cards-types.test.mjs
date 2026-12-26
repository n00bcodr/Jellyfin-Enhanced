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
async function drawnCard(t, type, item, { config = {}, server = {}, before = () => {} } = {}) {
  const page = await tagPage(t, '', { library: { one: item }, server, settings: { qualityTagsEnabled: false, [`${type}TagsEnabled`]: true, qualityTagsPreferredAudioLanguage: 'none' }, config });
  Object.assign(page.JE, { t: key => key, _cacheManager: { register() {}, markDirty() {} } });
  Object.assign(page.JE.helpers, { addCSS() {} });
  page.time = NOW;
  page.window.Date.now = () => page.time;
  for (const file of ['core/ui-kit.js', 'core/media-language.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'tags/tag-layout-styles.js', 'tags/rating-sources.js', 'tags/status-vocabulary.js']) page.load(file);
  before(page);
  page.load(`tags/${FILES[type][1]}.js`);
  page.JE[`initialize${FILES[type][0]}Tags`]();
  const kind = card('one', undefined, { type: item.Type });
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

test('rating tags: what Spoiler Guard withholds by now does not come back, and what it no longer withholds is there', async t => {
  const guarded = new Set(), guard = { isEnabledFor: id => guarded.has(id), isLoadOk: () => true, isLoaded: () => true };
  const page = await drawnCard(t, 'rating', { Type: 'Series', CommunityRating: 8.4 }, { config: { SpoilerBlurEnabled: true }, before: ({ JE }) => { JE.spoilerBlur = guard; } });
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
