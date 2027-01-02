import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHarness } from '../../helpers/harness.mjs';

// Tag images (#958): the administrator uploads an image per quality catalog label or award; the public configuration
// lists them in QualityTagImages and AwardsTagImages, and core/tag-layout.js shows the image instead of the chip's text, after hidden
// tags, density and tag text, before the limit. Native posters draw the same files
// (tests/backend/Features/MediaTags/PosterTags/TagImageTests.cs).

const en = JSON.parse(readFileSync(new URL('../../../../Jellyfin.Plugin.JellyfinEnhanced/js/locales/en.json', import.meta.url)));
const CARD = '<div class="card" data-type="Movie" data-id="a"><div class="cardBox"><div class="cardScalable"><div class="cardImageContainer"></div><div class="je-tag-host"></div></div><div class="cardText">Title</div></div></div>';
const IMAGES = { '4K': { Slug: '4k', Version: 'abc123', Width: 120, Height: 40 }, HEVC: { Slug: 'hevc', Version: 'def456', Width: 90, Height: 30 } };
const ENTRY = { Type: 'Movie', StreamData: { Sources: [{ Id: 'a' }], Streams: [{ Type: 'Video', Codec: 'hevc', Width: 3840, Height: 2160, SourceId: 'a' }, { Type: 'Audio', Codec: 'eac3', Channels: 6, ChannelLayout: '5.1', SourceId: 'a' }] } };

function setup(t, { settings = {}, config = {}, boxed = false } = {}) {
  const renderers = new Map();
  const h = createHarness({ html: CARD,
    JE: { currentSettings: { tagLayoutSettingsVersion: 1, qualityTagsEnabled: true, qualityTagsPreferredAudioLanguage: 'none', tagGroupCaps: { quality: 0 }, ...settings },
      pluginConfig: { QualityTagImages: IMAGES, ...config },
      t: (key, params = {}) => Object.entries(params).reduce((s, [k, v]) => s.replace(`{${k}}`, String(v)), en[key] || key),
      session: { getUserId: () => 'a', getServerId: () => 's', onUserChange() {} },
      _cacheManager: { register() {}, markDirty() {} }, cdn: { url: (a, b) => `http://jf/${a}/${b}`, flagSvg: () => 'data:,' },
      tagPipeline: { tagStripRevision: () => 'none', registerRenderer: (id, renderer) => renderers.set(id, renderer), getRenderer: (id) => renderers.get(id), clearProcessed() {}, scheduleScan() {} } },
    apiClient: { getUrl: (path, query) => `http://jf/${path}${query ? `?${new URLSearchParams(query)}` : ''}` },
    fetch: async () => ({ ok: true, text: async () => '' }) });
  t.after(() => h.close());
  // jsdom has no CSS.supports: without it the chip falls back to the image alone. A browser with aspect-ratio keeps
  // the text chip's box (tests/browser/quality-tag-images.spec.cjs measures it).
  if (boxed) h.window.CSS = { supports: (prop) => prop === 'aspect-ratio' || prop === 'writing-mode' };
  for (const file of ['core/ui-kit.js', 'core/media-language.js', 'extras/colored-ratings.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'tags/tag-layout-styles.js', 'tags/qualitytags.js', 'tags/awardstags.js']) h.load(file);
  h.JE.initializeQualityTags();
  h.JE.initializeAwardsTags();
  const host = h.document.querySelector('.je-tag-host');
  return { ...h, host,
    render() { renderers.get('quality').renderFromServerCache(host, ENTRY, 'a'); h.JE.core.tagLayout.flushFit?.(); },
    award() { renderers.get('awards').renderFromServerCache(host, { Type: 'Movie', Awards: { OscarWinner: true, OscarYear: 2024, EmmyWinner: true } }, 'a'); h.JE.core.tagLayout.flushFit?.();
      return Object.fromEntries([...host.querySelectorAll('.je-tag-slot:not([data-je-slot="hover"]) .awards-tag')].map((c) => [c.dataset.jeAward, c])); },
    chips: () => [...host.querySelectorAll('.je-tag-slot:not([data-je-slot="hover"]) .quality-overlay-label')] };
}

test('the lookup reads the public configuration by exact label and refuses an unsafe slug', t => {
  const h = setup(t);
  const I = h.JE.core.tagImages;
  assert.deepEqual(JSON.parse(JSON.stringify(I.of('quality', '4K'))), { src: 'http://jf/JellyfinEnhanced/quality-tag-image/4k?v=abc123', width: 120, height: 40 });
  assert.equal(I.of('quality', '4k'), null, 'labels are exact');
  assert.equal(I.of('quality', undefined), null);
  assert.equal(I.of('quality', 'toString'), null, 'no prototype keys');
  h.JE.pluginConfig.QualityTagImages = { '4K': { Slug: '../x', Version: '1', Width: 10, Height: 10 } };
  assert.equal(I.of('quality', '4K'), null);
  h.JE.pluginConfig.QualityTagImages = null;
  assert.equal(I.of('quality', '4K'), null);
});

test('a chip with an image shows the image, keeps its text for readers, and leaves the other chips as text (no aspect-ratio)', t => {
  const h = setup(t);
  h.render();
  const chips = h.chips();
  const uhd = chips.find((c) => c.dataset.quality === '4K');
  const img = uhd?.querySelector('img.je-quality-image');
  assert.ok(img, '4K shows its image');
  assert.equal(img.getAttribute('src'), 'http://jf/JellyfinEnhanced/quality-tag-image/4k?v=abc123');
  assert.equal(img.getAttribute('width'), '120');
  assert.equal(uhd.textContent, '4K', 'the text stays for dots, the pill and screen readers');
  assert.ok(uhd.classList.contains('je-quality-image-chip'));
  assert.equal(uhd.style.getPropertyPriority('background'), 'important', 'the chip paint is cleared over every stylesheet');
  assert.ok(chips.find((c) => c.dataset.quality === 'HEVC')?.querySelector('img'), 'HEVC has one too');
  const plain = chips.filter((c) => !['4K', 'HEVC'].includes(c.dataset.quality));
  assert.ok(plain.length > 0 && plain.every((c) => !c.querySelector('img')), 'labels without an image keep their text chip');
});

test('without images nothing changes', t => {
  const h = setup(t, { config: { QualityTagImages: null } });
  h.render();
  const chips = h.chips();
  assert.ok(chips.length > 0);
  assert.ok(chips.every((c) => !c.querySelector('img') && !c.classList.contains('je-quality-image-chip')));
});

test('hidden tags stay hidden, compact density and tag text still apply underneath, and the limit counts image chips', t => {
  const hidden = setup(t, { config: { TagHiddenValues: { quality: ['4K'] } } });
  hidden.render();
  assert.ok(!hidden.chips().some((c) => c.dataset.quality === '4K'), 'a hidden label is not drawn as an image either');

  const compact = setup(t, { settings: { tagLabelDensity: 'compact' }, config: { TagTextOverrides: JSON.stringify({ quality: { HEVC: 'H.265' } }) } });
  compact.render();
  const hevc = compact.chips().find((c) => c.dataset.quality === 'HEVC');
  assert.ok(hevc?.querySelector('img'), 'compact keeps the image');
  assert.equal(hevc.textContent, 'H.265', 'the readable text is the administrator\'s text');

  const capped = setup(t, { settings: { tagGroupCaps: { quality: 1 } } });
  capped.render();
  const chips = capped.chips();
  assert.equal(chips.length, 1);
  assert.equal(chips[0].dataset.quality, '4K');
  assert.ok(chips[0].querySelector('img'));
});

test('an image that fails to load gives the text chip back', t => {
  const h = setup(t);
  h.render();
  const chip = h.chips().find((c) => c.dataset.quality === '4K');
  chip.querySelector('img').dispatchEvent(new h.window.Event('error'));
  assert.equal(chip.querySelector('img'), null);
  assert.equal(chip.textContent, '4K');
  assert.ok(!chip.classList.contains('je-quality-image-chip'));
  assert.equal(chip.style.getPropertyValue('background'), '');
});

test('with aspect-ratio the chip keeps its text box and paints the image over it, as wide as the image\'s shape', t => {
  const h = setup(t, { boxed: true });
  h.render();
  const chips = h.chips();
  const uhd = chips.find((c) => c.dataset.quality === '4K');
  assert.ok(uhd.classList.contains('je-quality-image-box'));
  assert.equal(uhd.style.getPropertyValue('aspect-ratio'), '3 / 1', '120 x 40');
  assert.equal(chips.find((c) => c.dataset.quality === 'HEVC').style.getPropertyValue('aspect-ratio'), '3 / 1', '90 x 30');
  assert.match(uhd.style.getPropertyValue('background-image'), /url\("?http:\/\/jf\/JellyfinEnhanced\/quality-tag-image\/4k\?v=abc123"?\)/);
  assert.equal(uhd.style.getPropertyValue('background-origin'), 'border-box');
  for (const prop of ['background-image', 'background-color', 'border-color', 'box-shadow', 'aspect-ratio']) {
    assert.equal(uhd.style.getPropertyPriority(prop), 'important', `${prop} wins over Tag Styles`);
  }
  // Padding and border width stay the stylesheet's, so the box matches a text chip's.
  assert.equal(uhd.style.getPropertyValue('padding'), '');
  assert.equal(uhd.style.getPropertyValue('border-width'), '');
  assert.equal(uhd.querySelector('.je-quality-image-text').textContent, '4K');
  assert.ok(uhd.querySelector('img.je-quality-image'), 'the hidden image still reports a failed load');

  h.JE.tagPipeline.getRenderer('quality').injectCss?.();
  const css = [...h.document.querySelectorAll('style')].map((s) => s.textContent).join('\n');
  assert.match(css, /\.je-quality-image-box\s*\{[^}]*writing-mode:\s*vertical-lr/);
  assert.doesNotMatch(css.match(/\.je-quality-image-box\s*\{[^}]*\}/)[0], /padding|\bborder(-width)?\s*:|[^-]height\s*:/, 'nothing changes the box the text chip would have');

  uhd.querySelector('img').dispatchEvent(new h.window.Event('error'));
  assert.ok(!uhd.classList.contains('je-quality-image-box'));
  for (const prop of ['background-image', 'border-color', 'aspect-ratio', 'box-shadow']) assert.equal(uhd.style.getPropertyValue(prop), '', `${prop} is cleared`);
  assert.equal(uhd.textContent, '4K');
});

test('a very wide image is at most five times as wide as high, like native posters', t => {
  const h = setup(t, { boxed: true, config: { QualityTagImages: { '4K': { Slug: '4k', Version: 'x', Width: 1000, Height: 50 } } } });
  h.render();
  const { style } = h.chips().find((c) => c.dataset.quality === '4K');
  assert.equal(style.getPropertyValue('aspect-ratio'), '5 / 1');
  assert.equal(style.getPropertyValue('background-size'), 'contain', 'fitted into the box, which has another shape than it');
});

const OSCAR = { oscar: { Slug: 'oscar', Version: 'o1', Width: 80, Height: 40 } };

test('an award with an image shows it instead of its logo and words, from its own route, and the other awards stay', t => {
  const h = setup(t, { boxed: true, settings: { awardsTagsEnabled: true }, config: { AwardsTagsEnabled: true, QualityTagImages: null, AwardsTagImages: OSCAR } });
  const { oscar, emmy } = h.award();
  assert.equal(oscar.style.getPropertyValue('aspect-ratio'), '2 / 1');
  assert.equal(oscar.querySelector('img.je-quality-image').getAttribute('src'), 'http://jf/JellyfinEnhanced/awards-tag-image/oscar?v=o1');
  assert.equal(oscar.querySelector('.awards-tag-logo'), null);
  assert.equal(oscar.textContent, en.awards_tags_oscar, 'the name stays for readers');
  assert.match(oscar.title, /2024$/, 'and so does the tooltip with the year');
  assert.ok(emmy.querySelector('.awards-tag-logo') && !emmy.querySelector('.je-quality-image'));

  oscar.querySelector('img').dispatchEvent(new h.window.Event('error'));
  assert.ok(oscar.querySelector('.awards-tag-logo img'), 'a failed image gives the logo and the words back');
  assert.equal(oscar.textContent, en.awards_tags_oscar);
  assert.equal(oscar.style.getPropertyValue('aspect-ratio'), '');
});

test('award images and quality images never answer for each other', t => {
  const h = setup(t, { config: { QualityTagImages: null, AwardsTagImages: { ...OSCAR, '4K': { Slug: '4k', Version: '1', Width: 10, Height: 10 } } } });
  const I = h.JE.core.tagImages;
  assert.equal(I.of('quality', '4K'), null);
  assert.deepEqual([I.any('quality'), I.any('awards')], [false, true]);
});
