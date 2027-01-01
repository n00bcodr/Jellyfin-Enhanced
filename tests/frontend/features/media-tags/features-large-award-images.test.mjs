import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../../helpers/harness.mjs';

// Award images larger than the tags (client/src/features/media-tags/layout/large-awards.ts): each award's size, the
// arrangement and order. tests/browser/large-award-images.spec.cjs measures them; native posters follow the same rules
// (tests/backend/Features/MediaTags/PosterTags/LargeAwardImageTests.cs).

const image = (Slug, Width = 100, Height = 100) => ({ Slug, Version: '1', Width, Height });
const IMAGES = { oscar: image('oscar'), imdbTop250: image('imdbtop250'), letterboxdTop250: image('letterboxdtop250', 200, 100) };
const SIZES = JSON.stringify({ oscar: 40, emmy: 40, imdbTop250: 40, letterboxdTop250: 40 });
const FACTS = { OscarWinner: true, OscarYear: 2024, EmmyWinner: true, ImdbRank: 12, LetterboxdRank: 24 };

function setup(t, config = {}, settings = {}, { card = 'portraitCard', facts = FACTS } = {}) {
  const renderers = new Map();
  const h = createHarness({ html: `<div class="card ${card}" data-type="Movie" data-id="a"><div class="cardBox"><div class="cardScalable"><a class="cardImageContainer" href="#details"></a><div class="je-tag-host"></div></div><div class="cardText">Title</div></div></div>`,
    JE: { currentSettings: { awardsTagsEnabled: true, tagLayoutSettingsVersion: 1, tagGroupCaps: { awards: 0 }, awardsTagsPosition: 'bottom-right', ...settings },
      pluginConfig: { AwardsTagsEnabled: true, AwardsTagImages: IMAGES, AwardsTagImageSizes: SIZES, AwardsTagImageArrangement: 'stack', ...config },
      t: (key) => key,
      tagPipeline: { registerRenderer: (id, renderer) => renderers.set(id, renderer), getRenderer: (id) => renderers.get(id), clearProcessed() {}, scheduleScan() {} } },
    apiClient: { getUrl: (path) => `http://jf/${path}` } });
  t.after(() => h.close());
  for (const file of ['core/ui-kit.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'tags/tag-layout-styles.js', 'tags/awardstags.js']) h.load(file);
  h.JE.initializeAwardsTags();
  const host = h.document.querySelector('.je-tag-host');
  const render = () => { renderers.get('awards').undraw(host, true); renderers.get('awards').renderFromServerCache(host, { Awards: facts }, 'a'); };
  render();
  const ids = (selector) => [...host.querySelectorAll(selector)].map((el) => el.dataset.jeAward);
  return { ...h, host, render, box: () => host.querySelector('.je-award-large'), large: () => ids('.je-award-large-item'), tags: () => ids('.awards-tag') };
}

test('stacked: every award with an image is large, first in its corner, and the others stay tags', t => {
  const h = setup(t);
  assert.deepEqual(h.large(), ['oscar', 'imdbTop250', 'letterboxdTop250']);
  assert.deepEqual(h.tags(), ['emmy']);
  const slot = h.host.querySelector('.je-tag-slot[data-je-slot="br"]');
  assert.equal(slot.firstElementChild, h.box());
  assert.equal(h.box().dataset.jeArrangement, 'stack');
  const items = [...h.host.querySelectorAll('.je-award-large-item')];
  assert.deepEqual(items.map((i) => i.style.width), ['40%', '40%', '40%'], 'each fits a square of 40% of the width');
  assert.deepEqual([items[0].getAttribute('role'), items[0].getAttribute('aria-label')], ['img', 'awards_tags_oscar \u00b7 2024']);
  assert.equal(items[0].querySelector('img').getAttribute('src'), 'http://jf/JellyfinEnhanced/awards-tag-image/oscar');
  assert.equal(h.box().querySelector('a'), null, 'nothing in front of the card\'s own link and buttons');
});

test('side by side: as many as the card is wide, the next one is a tag with its image', t => {
  const h = setup(t, { AwardsTagImageArrangement: 'row' });
  assert.deepEqual(h.large(), ['oscar', 'imdbTop250']);
  assert.deepEqual(h.tags(), ['emmy', 'letterboxdTop250']);
  assert.ok(h.host.querySelector('.awards-tag[data-je-award="letterboxdTop250"] .je-quality-image'));
});

test('only the first: the first award with an image is large, the others are text and keep their own limit', t => {
  const h = setup(t, { AwardsTagImageArrangement: 'single', AwardsTagsOrder: ['emmy', 'imdbTop250', 'oscar'] }, { tagGroupCaps: { awards: 2 } });
  assert.deepEqual(h.large(), ['imdbTop250'], 'Emmy is first but has no image');
  assert.deepEqual(h.tags(), ['emmy', 'oscar']);
  assert.equal(h.host.querySelector('.awards-tag .je-quality-image'), null);
});

test('the limit counts large images when every award is large', t => {
  const h = setup(t, {}, { tagGroupCaps: { awards: 2 } });
  assert.deepEqual([h.large(), h.tags()], [['oscar'], ['emmy']]);
});

test('images stay as small as the tags: no size, no images, another layout, a centre position, a list row', t => {
  const small = [[{ AwardsTagImageSizes: null }], [{ AwardsTagImageSizes: '{broken' }], [{}, { tagLayout: 'bands' }], [{}, { tagLayout: 'summary' }], [{}, { awardsTagsPosition: 'bottom-center' }]];
  for (const [config, settings] of small) {
    const h = setup(t, config, settings);
    assert.equal(h.box(), null, JSON.stringify([config, settings]));
    assert.ok(h.host.querySelector('.je-quality-image') || settings?.tagLayout === 'summary');
  }
  assert.equal(setup(t, { AwardsTagImages: null }).box(), null);
});

test('a landscape card measures its images by its height', t => {
  const h = setup(t, {}, {}, { card: 'backdropCard' });
  assert.deepEqual(h.large(), ['oscar', 'imdbTop250', 'letterboxdTop250'].slice(0, h.large().length));
  assert.equal(h.host.querySelector('.je-award-large-item').style.width, '22.5%');
  assert.equal(h.large().length, 2, 'two of 40% fit nine tenths of the height');
});

test('each award has its own size; one without stays a tag with its image', t => {
  const h = setup(t, { AwardsTagImageSizes: '{"oscar":50,"letterboxdTop250":20}' });
  assert.deepEqual([...h.host.querySelectorAll('.je-award-large-item')].map((i) => [i.dataset.jeAward, i.style.width]), [['oscar', '50%'], ['letterboxdTop250', '20%']]);
  assert.deepEqual(h.tags(), ['emmy', 'imdbTop250']);
  assert.ok(h.host.querySelector('.awards-tag[data-je-award="imdbTop250"] .je-quality-image'));
  const single = setup(t, { AwardsTagImageArrangement: 'single', AwardsTagImageSizes: '{"imdbTop250":30}' });
  assert.deepEqual([single.large(), single.tags()], [['imdbTop250'], ['oscar', 'emmy', 'letterboxdTop250']], 'the first one with a size');
});

test('hidden awards are not drawn large, and an image that no longer loads gives the award\'s own tag back', t => {
  const h = setup(t, { TagHiddenValues: { Awards: ['oscar'] } });
  assert.deepEqual(h.large(), ['imdbTop250', 'letterboxdTop250']);
  const img = h.host.querySelector('.je-award-large-item img');
  img.onerror();
  assert.deepEqual(h.large(), ['letterboxdTop250']);
  const own = h.box().querySelector('.awards-tag.je-award-large-own');
  assert.ok(own.querySelector('.awards-tag-logo'), 'with its logo and words');
});

test('a title that loses its awards leaves nothing behind', t => {
  const h = setup(t);
  h.JE.core.tagLayout.removeGroupEverywhere('awards');
  assert.equal(h.host.querySelector('.je-tag-slot, .je-award-large'), null);
});
