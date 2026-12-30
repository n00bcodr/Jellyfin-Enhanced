import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup } from '../helpers/admin-tags-page.mjs';

// The admin "Quality tag images" card (js/enhanced/admintags/sections/quality-images.js, #958) over the real list the
// server sends (tests/frontend/fixtures/quality-tag-image-labels.json, checked against the catalog by
// QualityTagImageTests): grouped by quality category, each group collapsible, only the common tags and those with an
// image until every tag is asked for, and a filter that always searches every tag.

const LABELS = JSON.parse(readFileSync(new URL('../fixtures/quality-tag-image-labels.json', import.meta.url), 'utf8'));
const COLOURS = 'http://jellyfin.test/web/index.html#/configurationpage?name=Jellyfin%20Enhanced&jeSection=media-tags&tab=colours';

/** The card with the server's list, where DTS-HD HRA (not a common tag) already has an image. */
async function open(t) {
  const list = { Labels: LABELS.map((l) => ({ ...l, Version: l.Label === 'DTS-HD HRA' ? 'v1' : null, Width: l.Label === 'DTS-HD HRA' ? 90 : null, Height: l.Label === 'DTS-HD HRA' ? 30 : null })), MaxFileBytes: 1048576, MaxWidth: 1024, MaxHeight: 512, MinSide: 8 };
  const h = setup(t, { url: COLOURS, routes: { '/JellyfinEnhanced/quality-tag-images': () => structuredClone(list) } });
  const card = () => h.root.querySelector('[data-section="quality-images"]');
  for (let i = 0; i < 50 && !card()?.querySelector('.je-qti-slot'); i++) await h.settle();
  assert.ok(card()?.querySelector('.je-qti-slot'), 'the card drew its slots');
  const slots = () => [...card().querySelectorAll('.je-qti-slot')].map((s) => s.querySelector('.je-qti-name').textContent);
  const groups = () => [...card().querySelectorAll('.je-qti-group')].map((g) => ({ key: g.dataset.qtiGroup, open: g.open, count: g.querySelector('.je-qti-group-count').textContent, labels: [...g.querySelectorAll('.je-qti-name')].map((n) => n.textContent) }));
  const filter = (text) => { const input = card().querySelector('[data-qti-filter]'); input.value = text; input.dispatchEvent(new h.window.Event('input')); };
  return { h, card, slots, groups, filter, all: () => card().querySelector('[data-qti-all]') };
}

test('the list is grouped by category in stacking order, showing the common tags and those with an image', async t => {
  const { slots, groups, all } = await open(t);
  assert.equal(LABELS.length, 93, 'the fixture is the whole catalog');
  const shown = groups();
  assert.deepEqual(shown.map((g) => g.key), ['resolution', 'dynamicRange', 'videoCodec', 'audioInfo', 'source', 'specialFormat', 'edition']);
  assert.deepEqual(shown[0].labels, ['4K', '1080p', '720p', 'SD'], 'resolution, best first, the way chips stack');
  assert.deepEqual(shown[1].labels, ['Dolby Vision', 'HDR10+', 'HDR10', 'HDR', 'SDR']);
  assert.ok(shown.find((g) => g.key === 'audioInfo').labels.includes('DTS-HD HRA'), 'a tag with an image always shows');
  assert.ok(!slots().includes('8K') && !slots().includes('XVID') && !slots().includes('Rogue Cut'), 'rare tags wait for Show all');
  assert.ok(shown.every((g) => !g.open), 'groups start collapsed');
  assert.match(shown[0].count, /^12 tags, 4 shown$/);
  assert.match(shown.find((g) => g.key === 'audioInfo').count, /^16 tags, 1 with an image, \d+ shown$/);
  assert.ok(slots().length < 40, `a short list: ${slots().length}`);
  assert.equal(all().hidden, false);
  assert.match(all().textContent, /^Show all 93 tags \(\d+ more\)$/);
  assert.equal(all().getAttribute('aria-expanded'), 'false');
});

test('Show all lists every tag, and Show only common tags goes back', async t => {
  const { slots, groups, all } = await open(t);
  all().click();
  assert.equal(slots().length, 93);
  assert.deepEqual(groups()[0].labels, ['8K', '4K', '1440p', '1080p', '1080i', '720p', '576p', '576i', '480p', '480i', 'LOW-RES', 'SD']);
  assert.equal(groups().find((g) => g.key === 'edition').labels[0], 'Alternate Cut', 'editions alphabetically');
  assert.equal(all().textContent, 'Show only common tags');
  assert.equal(all().getAttribute('aria-expanded'), 'true');
  all().click();
  assert.ok(slots().length < 40);
});

test('groups are collapsed until opened, and an opened one stays open through a redraw; a search opens what it finds', async t => {
  const { h, card, groups, filter, all } = await open(t);
  const resolution = card().querySelector('[data-qti-group="resolution"]');
  resolution.open = true;
  resolution.dispatchEvent(new h.window.Event('toggle'));
  all().click();
  assert.equal(groups().find((g) => g.key === 'resolution').open, true, 'still open after Show all');
  assert.equal(groups().filter((g) => g.open).length, 1, 'the others stay collapsed');
  filter('480');
  assert.deepEqual(groups().map((g) => [g.key, g.open, g.labels]), [['resolution', true, ['480p', '480i']]], 'the search covers every tag and opens its group');
  filter('');
  assert.deepEqual(groups().filter((g) => g.open).map((g) => g.key), ['resolution'], 'what was open comes back with the full list');
});

test('the filter searches every tag, not only the common ones, and says when nothing matches', async t => {
  const { card, slots, filter, all } = await open(t);
  filter('rogue');
  assert.deepEqual(slots(), ['Rogue Cut']);
  assert.equal(all().hidden, true, 'Show all has nothing to add to a search');
  filter('xvid');
  assert.deepEqual(slots(), ['XVID']);
  filter('nothing like this');
  assert.deepEqual(slots(), []);
  assert.equal(card().querySelector('[data-qti-status]').textContent, 'No quality tag matches "nothing like this".');
});
