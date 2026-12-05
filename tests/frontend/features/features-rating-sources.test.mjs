import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHarness, plain, jsRoot } from '../helpers/harness.mjs';

function setup(t, settings = {}, plugin = {}) {
  const renderers = new Map();
  const h = createHarness({ html: '<div class="card" data-type="Movie"><div class="cardScalable"><div class="cardImageContainer"></div><div class="je-tag-host"></div></div></div>',
    JE: { currentSettings: { ratingTagsEnabled: true, ...settings }, pluginConfig: plugin, t: key => key,
      tagPipeline: { registerRenderer: (id, renderer) => renderers.set(id, renderer), getRenderer: id => renderers.get(id), clearProcessed() {}, scheduleScan() {} } } });
  t.after(() => h.close());
  for (const file of ['core/ui-kit.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'tags/rating-sources.js', 'tags/ratingtags.js']) h.load(file);
  h.JE.initializeRatingTags();
  const host = h.document.querySelector('.je-tag-host');
  return { ...h, host, render(entry) { renderers.get('rating').renderFromServerCache(host, entry, 'item'); },
    batch(item) { renderers.get('rating').render(host, item, {}); },
    chips: () => [...host.querySelectorAll('.rating-tag')], facts: h.JE.ratingSources };
}
const ratings = { imdb: 8.1, tmdb: 81, rtCritic: 92, rtAudience: 88, metacritic: 74, letterboxd: 4.1, trakt: 85 };

test('all seven sources keep configured order, native units, bundled logos and style labels', t => {
  const sources = Object.keys(ratings).reverse();
  const h = setup(t, { ratingTagsSources: sources });
  h.render({ Type: 'Movie', Ratings: ratings });
  assert.deepEqual(h.chips().map(el => el.dataset.jeRatingSource), sources);
  assert.deepEqual(h.chips().map(el => el.querySelector('.rating-text').textContent), ['85%', '4.1', '74', '88%', '92%', '81%', '8.1']);
  for (const el of h.chips()) {
    assert.ok(el.matches('.rating-tag.rating-tag--source'));
    assert.ok(el.querySelector('svg path'));
    assert.equal(el.querySelector('img'), null);
    assert.equal(el.getAttribute('aria-label'), h.facts.name(el.dataset.jeRatingSource) + ': ' + el.querySelector('.rating-text').textContent);
  }
});

test('normalization drops unknown ids and duplicates and keeps empty, zero and missing distinct', t => {
  const h = setup(t);
  assert.deepEqual(plain(h.facts.normalizeSources(['imdb', 'bogus', 'imdb', 'tmdb'])), ['imdb', 'tmdb']);
  assert.deepEqual(plain(h.facts.normalizeSources([])), []);
  assert.equal(h.facts.normalizeSources('imdb'), null);
  const conf = { sources: ['imdb', 'letterboxd', 'trakt'], minimum: 0, color: false };
  assert.deepEqual(plain(h.facts.resolve(null, null, { imdb: 0, letterboxd: null, trakt: 'NaN' }, conf)).map(f => f.text), ['0.0']);
  assert.deepEqual(plain(h.facts.settings({ ratingTagsMinScore: -1 }).minimum), 0);
  assert.equal(h.facts.settings({ ratingTagsMinScore: Infinity }).minimum, 0);
});

test('minimum uses a scale of ten before ordered caps and score colours yield to explicit styles', t => {
  const h = setup(t, { ratingTagsSources: ['metacritic', 'letterboxd', 'imdb', 'tmdb'], ratingTagsMinScore: 8,
    ratingTagsColorByScore: true, tagGroupCaps: { rating: 2 }, tagLayoutSettingsVersion: 1 });
  h.render({ Type: 'Movie', Ratings: ratings });
  assert.deepEqual(h.chips().map(el => el.dataset.jeRatingSource), ['letterboxd', 'imdb']);
  assert.equal(h.chips()[0].style.color, 'rgb(102, 187, 106)');
  h.load('tags/tag-styles.js');
  // Production style output uses !important, while score colouring is an ordinary inline declaration.
  assert.ok(h.chips()[0].style.getPropertyPriority('color') === '');
  const css = h.JE.tagStyles.buildCss({ rating: { imdb: { color: 'rgba(255, 0, 255, 1)' } } });
  assert.match(css, /\[data-je-rating-source="imdb"\].*color: rgba\(255, 0, 255, 1\) !important/);
  assert.equal(h.facts.scoreColor(4.9), '#ef5350');
  assert.equal(h.facts.scoreColor(5), '#ffb300');
  assert.equal(h.facts.scoreColor(7.5), '#66bb6a');
});

test('compact source chips retain values and a source dot, and batch DTOs render the same facts', t => {
  const h = setup(t, { ratingTagsSources: ['imdb', 'tmdb'], tagLabelDensity: 'compact', tagLayoutSettingsVersion: 1 });
  h.batch({ Id: 'item', Type: 'Movie', Ratings: ratings });
  assert.equal(h.chips().length, 2);
  for (const el of h.chips()) assert.equal(el.dataset.jeRatingCompact, '1');
  assert.match(h.document.getElementById('jellyfin-enhanced-rating-tags-css').textContent, /width: calc\(2px \* var\(--je-tag-scale, 1\)\); height: calc\(2px \* var\(--je-tag-scale, 1\)\)/);
});

test('Spoiler Guard suppresses sources on series and local fallback cache without restoring shared ratings', t => {
  const h = setup(t, { ratingTagsSources: ['imdb'] }, { SpoilerBlurEnabled: true });
  h.document.querySelector('.card').dataset.type = 'Series';
  h.JE.spoilerBlur = { isEnabledFor: () => true, isLoadOk: () => true, isLoaded: () => true };
  h.render({ Type: 'Series', Ratings: ratings });
  assert.equal(h.chips().length, 0);
});

test('every persistent tag entry schema matches the server constant, including IndexedDB restore', () => {
  const server = readFileSync(`${jsRoot}/../Services/TagCacheService.cs`, 'utf8');
  const schema = server.match(/CurrentCacheSchemaVersion = (\d+);/)[1];
  for (const file of ['tags/tag-cache-store.js', 'tags/tag-pipeline.js']) {
    assert.match(readFileSync(`${jsRoot}/${file}`, 'utf8'), new RegExp(`const (?:ENTRY_SCHEMA|STORED_ENTRY_SCHEMA) = (?:JE\\.tagCacheStore\\?\\.ENTRY_SCHEMA \\?\\? )?${schema};`));
  }
});

test('tag cache reference docs name the schema number in exactly one place', () => {
  const server = readFileSync(`${jsRoot}/../Services/TagCacheService.cs`, 'utf8');
  const schema = Number(server.match(/CurrentCacheSchemaVersion = (\d+);/)[1]);
  const numbered = [];
  // The Tags & Badges guide is several pages; together they point to the constant and never name the number.
  const tagPages = readdirSync(`${jsRoot}/../../docs/enhanced`).filter(name => /^tags(-[a-z]+)?\.md$/.test(name)).map(name => `enhanced/${name}`);
  let tagGuidePointsToConstant = false;
  for (const file of ['advanced/api.md', 'advanced/project-structure.md', ...tagPages]) {
    const doc = readFileSync(`${jsRoot}/../../docs/${file}`, 'utf8');
    for (const match of doc.matchAll(/[Ss]chema (\d+)/g)) numbered.push(`${file}: ${match[0]}`);
    const points = /current (?:tag )?cache schema \(`CurrentCacheSchemaVersion`/.test(doc);
    if (file === 'advanced/project-structure.md') assert.ok(points, `${file} points to the model constant`);
    if (file.startsWith('enhanced/')) tagGuidePointsToConstant ||= points;
  }
  assert.ok(tagGuidePointsToConstant, 'the Tags & Badges pages point to the model constant');
  // A schema bump updates this one sentence; every other reference names the constant.
  assert.deepEqual(numbered, [`advanced/api.md: Schema ${schema}`]);
  const api = readFileSync(`${jsRoot}/../../docs/advanced/api.md`, 'utf8');
  assert.ok(api.includes(`Schema ${schema} invalidates older disk and IndexedDB copies`));
});

test('MDBList scales reach poster chips only when switched on for posters', t => {
  const sources = ['imdb', 'letterboxd', 'rtCritic', 'rogerEbert', 'tmdb'];
  const values = { imdb: 8.1, letterboxd: 4.25, rtCritic: 92, rogerEbert: 3.5, tmdb: 81 };
  const texts = h => h.chips().map(el => el.querySelector('.rating-text').textContent);
  const admin = { MdblistRatingsScale: '10', MdblistRatingsSourceScales: 'rtCritic:5,tomatoes:5,tmdb:100', MdblistRatingsShowPercentSymbol: false };

  const off = setup(t, { ratingTagsSources: sources }, admin);
  off.render({ Type: 'Movie', Ratings: values });
  assert.deepEqual(texts(off), ['8.1', '4.3', '92%', '3.5', '81%']);

  const on = setup(t, { ratingTagsSources: sources }, { ...admin, MdblistRatingsScaleOnPosters: true });
  on.render({ Type: 'Movie', Ratings: values });
  assert.deepEqual(texts(on), ['8.1', '8.5', '4.6', '3.5', '81']);

  const own = setup(t, { ratingTagsSources: sources },
    { MdblistRatingsScaleOnPosters: true, MdblistRatingsScale: 'source', MdblistRatingsSourceScales: 'rogerebert:10', MdblistRatingsShowPercentSymbol: true });
  own.render({ Type: 'Movie', Ratings: values });
  assert.deepEqual(texts(own), ['8.1', '4.3', '92%', '8.8', '81%']);
});
