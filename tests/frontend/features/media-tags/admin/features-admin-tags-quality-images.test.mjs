import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sharedAdminPage } from '../../../helpers/admin-tags-page.mjs';

// The admin "Tag images" card (client/src/features/media-tags/admin/sections/tag-images.ts, #958) over the real list the
// server sends (tests/frontend/fixtures/quality-tag-image-labels.json, checked against the catalog by
// TagImageTests): grouped by quality category, each group collapsible, only the common tags and those with an
// image until every tag is asked for, and a filter that always searches every tag.

const { setup } = sharedAdminPage({ sections: ['colours'], modules: ['enhanced/settingspanel/ui-panel-tag-portable.js'] });

const LABELS = JSON.parse(readFileSync(new URL('../../../fixtures/quality-tag-image-labels.json', import.meta.url), 'utf8'));
/** What GET awards-tag-images lists (TagImageTests checks the names and slugs). */
const AWARDS = [['imdbTop250', 'IMDb Top 250'], ['certifiedFresh', 'Certified Fresh'], ['oscar', 'Oscar Winner'], ['emmy', 'Emmy Winner'], ['letterboxdTop250', 'Letterboxd Top 250']]
  .map(([Label, Name], Rank) => ({ Label, Name, Slug: Label.toLowerCase(), Category: 'awards', Rank, Version: null, Width: null, Height: null }));
const COLOURS = 'http://jellyfin.test/web/index.html#/configurationpage?name=Jellyfin%20Enhanced&jeSection=media-tags&tab=colours';

/** The card with the server's list, where DTS-HD HRA (not a common tag) already has an image; `hra` changes that entry, `routes` adds answers. */
async function open(t, hra = {}, routes = {}, options = {}) {
  const list = { Labels: LABELS.map((l) => ({ ...l, Version: null, Width: null, Height: null, ...(l.Label === 'DTS-HD HRA' ? { Version: 'v1', Width: 90, Height: 30, ...hra } : {}) })), MaxFileBytes: 1048576, MaxWidth: 1024, MaxHeight: 512, MinSide: 8 };
  const h = setup(t, { url: COLOURS, ...options, routes: { '/JellyfinEnhanced/quality-tag-images': () => structuredClone(list), '/JellyfinEnhanced/awards-tag-images': () => ({ Labels: structuredClone(AWARDS) }), ...routes } });
  const card = () => h.root.querySelector('[data-section="tag-images"]');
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
  assert.deepEqual(shown.map((g) => g.key), ['resolution', 'dynamicRange', 'videoCodec', 'audioInfo', 'source', 'specialFormat', 'edition', 'awards']);
  assert.deepEqual(shown.at(-1).labels, ['Oscar Winner', 'Emmy Winner', 'IMDb Top 250', 'Letterboxd Top 250', 'Certified Fresh'], 'every award, in the order posters show them');
  assert.deepEqual(shown[0].labels, ['4K', '1080p', '720p', 'SD'], 'resolution, best first, the way chips stack');
  assert.deepEqual(shown[1].labels, ['Dolby Vision', 'HDR10+', 'HDR10', 'HDR', 'SDR']);
  assert.ok(shown.find((g) => g.key === 'audioInfo').labels.includes('DTS-HD HRA'), 'a tag with an image always shows');
  assert.ok(!slots().includes('8K') && !slots().includes('XVID') && !slots().includes('Rogue Cut'), 'rare tags wait for Show all');
  assert.ok(shown.every((g) => !g.open), 'groups start closed');
  assert.match(shown[0].count, /^12 tags, 4 shown$/);
  assert.match(shown.find((g) => g.key === 'audioInfo').count, /^16 tags, 1 with an image, \d+ shown$/);
  assert.ok(slots().length < 45, `a short list: ${slots().length}`);
  assert.equal(all().hidden, false);
  assert.match(all().textContent, /^Show all 98 tags \(\d+ more\)$/);
  assert.equal(all().getAttribute('aria-expanded'), 'false');
});

test('Show all lists every tag, and Show only common tags goes back', async t => {
  const { slots, groups, all } = await open(t);
  all().click();
  assert.equal(slots().length, 98);
  assert.ok(groups().every((g) => g.open), 'and shows them, in open groups');
  assert.deepEqual(groups()[0].labels, ['8K', '4K', '1440p', '1080p', '1080i', '720p', '576p', '576i', '480p', '480i', 'LOW-RES', 'SD']);
  assert.equal(groups().find((g) => g.key === 'edition').labels[0], 'Alternate Cut', 'editions alphabetically');
  assert.equal(all().textContent, 'Show only common tags');
  assert.equal(all().getAttribute('aria-expanded'), 'true');
  all().click();
  assert.ok(slots().length < 45);
  assert.ok(groups().every((g) => !g.open), 'the groups are as they were');
});

test('groups are closed until opened, and an opened one stays open through a redraw; a search opens what it finds', async t => {
  const { h, card, groups, filter, all } = await open(t);
  const opened = () => groups().filter((g) => g.open).map((g) => g.key);
  const resolution = card().querySelector('[data-qti-group="resolution"]');
  resolution.open = true;
  resolution.dispatchEvent(new h.window.Event('toggle'));
  all().click();
  assert.equal(opened().length, groups().length, 'Show all opens every group');
  all().click();
  assert.deepEqual(opened(), ['resolution'], 'and leaves only that one open when it is taken back');
  filter('480');
  assert.deepEqual(groups().map((g) => [g.key, g.open, g.labels]), [['resolution', true, ['480p', '480i']]], 'the search covers every tag and opens its group');
  filter('hevc');
  assert.deepEqual(opened(), ['videoCodec'], 'also one that was not opened');
  filter('');
  assert.deepEqual(opened(), ['resolution'], 'what was open comes back with the full list');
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
  assert.equal(card().querySelector('[data-qti-status]').textContent, 'No tag matches "nothing like this".');
});

/** The presets' colours for one tag, as the server's catalog has them. */
const PALETTES = { presets: ['default', 'glass'], age: [], groups: { quality: [{ key: '4K', name: '4K' }] },
  palettes: { default: { 'quality:4K': { background: 'rgb(4, 5, 6)', color: 'rgb(7, 8, 9)' } }, glass: { 'quality:4K': { background: 'rgb(1, 2, 3)', color: 'rgb(9, 9, 9)' } } } };

test('a tag without an image shows its chip as posters have it now: its colours, its own words, dimmed when hidden', async t => {
  const { h, card } = await open(t, {}, { '/tag-styles/catalog': () => structuredClone(PALETTES) });
  const chip = card().querySelector('[data-slug="4k"] .je-qti-text'), other = card().querySelector('[data-slug="1080p"] .je-qti-text');
  const looks = () => [chip.textContent, chip.style.background, chip.style.color, chip.classList.contains('je-qti-text--hidden'), chip.title];
  assert.deepEqual(looks(), ['4K', 'rgb(4, 5, 6)', 'rgb(7, 8, 9)', false, ''], 'also when the presets came after the list of tags');
  const $ = (selector) => h.root.querySelector(selector);
  $('.je-ts-preset[data-preset="glass"]').click();
  $('#tagStyleTabs .je-ts-tab[data-group="quality"]').click();
  $('#tagStyleTargetToggle').click();
  $('#tagStyleTargets .je-ts-target[data-label="4K"]').click();
  h.change($('#tagStyleText'), 'Ultra <b>');
  $('#tagStyleHide').click();
  assert.deepEqual(looks(), ['Ultra <b>', 'rgb(1, 2, 3)', 'rgb(9, 9, 9)', true, 'Hidden for everyone'], 'the same chip follows a change');
  assert.deepEqual([other.isConnected, other.textContent, other.title], [true, '1080p', '']);
  assert.equal(chip.querySelector('b'), null);
  $('.je-ta-snack .je-ta-button').click();
  assert.deepEqual(looks().slice(3), [false, ''], 'Undo shows it again here too');
});

test('importing settings and undoing the import update the empty slots even while the browser\'s public settings still hold the old values', async t => {
  const imported = { TagTextOverrides: JSON.stringify({ quality: { '4K': 'ULTRA HD' } }), TagHiddenValues: { Quality: ['1080p'] }, TagStylePreset: 'glass' };
  const { h, card, filter } = await open(t, {}, { '/tag-styles/catalog': () => structuredClone(PALETTES) }, { sections: ['colours', 'server-portable'] });
  const ajax = h.window.ApiClient.ajax;
  h.window.ApiClient.ajax = async (request) => {
    if (request.type === 'POST' && new URL(request.url).pathname.endsWith('/admin/media-tags/preview')) {
      const body = JSON.parse(request.data);
      const changes = Object.entries(body.settings)
        .filter(([k, v]) => JSON.stringify(h.server[k] ?? null) !== JSON.stringify(v ?? null))
        .map(([field, to]) => ({ field, from: h.server[field] ?? null, to }));
      return { kind: body.kind, v: 1, imported: body.settings, changes, skipped: [] };
    }
    return ajax(request);
  };
  const chip = (slug) => card().querySelector(`[data-slug="${slug}"] .je-qti-text`);
  const state = (slug) => { const el = chip(slug); return [el.textContent, el.classList.contains('je-qti-text--hidden'), el.title]; };
  assert.deepEqual(state('4k'), ['4K', false, '']);
  assert.deepEqual(state('1080p'), ['1080p', false, '']);

  // Public settings hold the pre-import values and have not caught up when the import finishes.
  h.$('#jeTaTab-server').click();
  h.$('#jeTaImport').click();
  h.$('.je-pt-dialog [data-pt-paste]').value = JSON.stringify({ v: 1, kind: 'je-media-tags-admin', settings: imported });
  h.$('.je-pt-dialog [data-pt-action="next"]').click();
  for (let i = 0; i < 50 && !h.$('.je-pt-dialog [data-pt-action="apply"]'); i++) await h.settle();
  h.$('.je-pt-dialog [data-pt-action="apply"]').click();
  for (let i = 0; i < 50 && (h.$('.je-pt-dialog') || !h.$('.je-ta-snack')); i++) await h.settle();
  h.$('#jeTaTab-colours').click();
  assert.deepEqual(state('4k'), ['ULTRA HD', false, ''], 'the empty slot follows the imported words');
  assert.deepEqual([chip('4k').style.background, chip('4k').style.color], ['rgb(1, 2, 3)', 'rgb(9, 9, 9)']);
  assert.deepEqual(state('1080p'), ['1080p', true, 'Hidden for everyone'], 'and hides the newly hidden tag');
  // Drawing the slots anew (a search) reads the page settings too.
  filter('4k');
  assert.deepEqual(state('4k'), ['ULTRA HD', false, '']);
  filter('');

  // Public settings caught up to the imported values before the administrator undoes the import.
  Object.assign(h.JE.pluginConfig, structuredClone(imported));
  h.$('.je-ta-snack .je-ta-button').click();
  await h.ctx.flush();
  await h.settle();
  assert.deepEqual(state('4k'), ['4K', false, ''], 'Undo restores the words before the import');
  assert.deepEqual([chip('4k').style.background, chip('4k').style.color], ['rgb(4, 5, 6)', 'rgb(7, 8, 9)']);
  assert.deepEqual(state('1080p'), ['1080p', false, '']);
});

/** The card with a server that stores and removes, and what the keyboard stands on once a change is through. */
async function keyboard(t, hra) {
  const { h, card } = await open(t, hra);
  h.window.fetch = async (url, options = {}) => (options.method === 'DELETE' ? { ok: true, status: 204 }
    : options.method === 'POST' ? { ok: true, status: 200, json: async () => ({ Version: 'v2', Width: 90, Height: 30 }) }
      : { ok: true, status: 200, blob: async () => new h.window.Blob(['old'], { type: 'image/png' }) });
  const slot = (slug) => card().querySelector(`[data-slug="${slug}"]`);
  const buttons = (slug) => [...slot(slug).querySelectorAll('button')];
  const line = (key) => card().querySelector(`[data-qti-group="${key}"] summary`);
  const after = async (done) => {
    for (let i = 0; i < 50 && !done(); i++) await h.settle();
    assert.ok(done(), 'the change is through');
    return h.document.activeElement;
  };
  const upload = (slug) => {
    const input = slot(slug).querySelector('input[type="file"]');
    Object.defineProperty(input, 'files', { value: [new h.window.File(['new'], 'new.png', { type: 'image/png' })] });
    input.dispatchEvent(new h.window.Event('change'));
    return after(() => slot(slug).querySelector('img')?.src.includes('v2') && !buttons(slug)[0].disabled);
  };
  const remove = (slug) => {
    buttons(slug)[1].focus();
    buttons(slug)[1].click();
    return after(() => !slot(slug)?.querySelector('img') && !slot(slug)?.querySelector('button').disabled);
  };
  return { card, buttons, line, upload, remove };
}

test('the button that was pressed has the focus again once the image is stored or removed', async t => {
  const { buttons, upload, remove } = await keyboard(t);
  buttons('dts-hd-ma')[0].focus();
  assert.equal((await upload('dts-hd-ma')).getAttribute('aria-label'), 'Replace the DTS-HD MA image');
  assert.equal((await remove('dts-hd-ma')).getAttribute('aria-label'), 'Upload an image for DTS-HD MA', 'the slot has no Remove any more');
});

test('a tag that leaves the short list with its image hands the focus to its group, and a group\'s line keeps it', async t => {
  const { line, upload, remove } = await keyboard(t);
  assert.equal(await remove('dts-hd-hra'), line('audioInfo'));
  assert.equal(await upload('dts-hd-ma'), line('audioInfo'), 'also when the list is drawn anew under it');
});

test('when its group leaves the list too, Show all has the focus', async t => {
  const { card, remove } = await keyboard(t, { Category: 'something new' });
  assert.equal(await remove('dts-hd-hra'), card().querySelector('[data-qti-all]'));
});

for (const [readable, undo] of [[true, true], [false, false]]) test(`replacing an image offers Undo only when the old one could be kept (read: ${readable})`, async t => {
  const { h, card } = await open(t);
  const asked = [];
  h.window.fetch = async (url, options = {}) => {
    const method = options.method || 'GET';
    asked.push(method);
    if (method === 'GET') return readable ? { ok: true, status: 200, blob: async () => new h.window.Blob(['old'], { type: 'image/png' }) } : { ok: false, status: 502 };
    return { ok: true, status: 200, json: async () => ({ Version: 'v2', Width: 90, Height: 30 }) };
  };
  const slot = [...card().querySelectorAll('.je-qti-slot')].find(s => s.querySelector('.je-qti-name').textContent === 'DTS-HD HRA');
  const input = slot.querySelector('input[type="file"]');
  Object.defineProperty(input, 'files', { value: [new h.window.File(['new'], 'new.png', { type: 'image/png' })] });
  input.dispatchEvent(new h.window.Event('change'));
  for (let i = 0; i < 50 && !h.$('.je-ta-snack'); i++) await h.settle();
  assert.deepEqual(asked, ['GET', 'POST']);
  assert.match(h.$('.je-ta-snack').textContent, /DTS-HD HRA image replaced/);
  assert.equal(!!h.$('.je-ta-snack .je-ta-button'), undo);
});

for (const [what, slug, before] of [['a first image', 'dts-hd-ma', null], ['a replaced image', 'dts-hd-hra', 'v1'], ['a removed image', 'dts-hd-hra', 'v1']]) test(`Undo of ${what} puts back what was there, but leaves an image another administrator stored since`, async t => {
  for (const other of [null, 'vB']) {
    const { h, card, all } = await open(t);
    all().click(); // a tag that is not a common one keeps its slot without an image
    let stored = before, uploads = 0;
    // The server: an upload or removal that names the image it belongs to is refused when another one is there.
    h.window.fetch = async (url, options = {}) => {
      const described = (status) => ({ ok: status < 400, status, json: async () => ({ Label: 'the tag', Slug: slug, Version: stored, Width: 90, Height: 30 }) });
      if (!options.method) return { ok: true, status: 200, blob: async () => new h.window.Blob([stored], { type: 'image/png' }) };
      const expected = new URL(url).searchParams.get('expected');
      if (expected !== null && expected !== (stored ?? 'none')) return described(409);
      if (options.method === 'DELETE') { stored = null; return { ok: true, status: 204 }; }
      stored = `v${++uploads + 1}`;
      return described(200);
    };
    const slot = () => card().querySelector(`[data-slug="${slug}"]`);
    if (what === 'a removed image') slot().querySelectorAll('button')[1].click();
    else {
      const input = slot().querySelector('input[type="file"]');
      Object.defineProperty(input, 'files', { value: [new h.window.File(['A'], 'a.png', { type: 'image/png' })] });
      input.dispatchEvent(new h.window.Event('change'));
    }
    const undo = () => h.$('.je-ta-snack .je-ta-button');
    for (let i = 0; i < 50 && !undo(); i++) await h.settle();
    assert.notEqual(stored, before, 'the change is on the server');
    if (other) stored = other;
    undo().click();
    for (let i = 0; i < 50 && slot()?.getAttribute('aria-busy') === 'true'; i++) await h.settle();
    if (other) {
      assert.equal(stored, other, 'the other administrator\'s image stays');
      assert.ok(slot().querySelector('img').src.includes(other), 'and the page shows it');
      assert.match(h.$('.je-ta-snack').textContent, /^Changed elsewhere: the tag$/);
    } else assert.equal(!!stored, !!before, 'without a change in between, Undo works');
  }
});

test('an award takes an image through its own route, and this page\'s posters get it under the award\'s id', async t => {
  const { h, card } = await open(t);
  const asked = [];
  h.window.fetch = async (url, options = {}) => {
    asked.push([options.method || 'GET', new URL(url).pathname]);
    return { ok: true, status: 200, json: async () => ({ Label: 'oscar', Version: 'o1', Width: 80, Height: 40 }) };
  };
  const slot = () => card().querySelector('[data-slug="awards-oscar"]');
  assert.equal(slot().querySelector('.je-qti-text').textContent, 'Oscar Winner');
  const input = slot().querySelector('input[type="file"]');
  Object.defineProperty(input, 'files', { value: [new h.window.File(['new'], 'new.png', { type: 'image/png' })] });
  input.dispatchEvent(new h.window.Event('change'));
  for (let i = 0; i < 50 && !h.$('.je-ta-snack'); i++) await h.settle();
  assert.deepEqual(asked, [['POST', '/JellyfinEnhanced/awards-tag-images/oscar']]);
  assert.match(slot().querySelector('img').src, /\/JellyfinEnhanced\/awards-tag-image\/oscar\?v=o1$/);
  assert.deepEqual(JSON.parse(JSON.stringify(h.JE.pluginConfig.AwardsTagImages)), { oscar: { Slug: 'oscar', Version: 'o1', Width: 80, Height: 40 } });
  assert.equal(h.JE.pluginConfig.QualityTagImages, undefined, 'quality images are left alone');
  assert.match(h.$('.je-ta-snack').textContent, /^Oscar Winner now shows an image/);
});

test('the awards: each image takes a percentage, the arrows order them, and the arrangement says what it does', async t => {
  const withImage = AWARDS.map((a) => (['oscar', 'imdbTop250'].includes(a.Label) ? { ...a, Version: 'a1', Width: 60, Height: 60 } : a));
  const { h, card, filter } = await open(t, {}, { '/JellyfinEnhanced/awards-tag-images': () => ({ Labels: structuredClone(withImage) }) });
  const row = (id) => card().querySelector(`[data-award="${id}"]`);
  const field = (id, kind = 'number') => row(id).querySelector(`[data-size="${kind}"]`);
  const caption = (id) => row(id).querySelector('[data-size-says]').textContent;
  const says = () => h.$('#awardsTagImageArrangementDesc').textContent;
  assert.deepEqual([...card().querySelectorAll('.je-ta-award-art')].map((a) => a.dataset.arrangement), ['stack', 'row', 'single'], 'each choice has its picture');
  assert.match(says(), /one above the other.*Takes effect once/);
  assert.deepEqual([field('oscar').value, caption('oscar')], ['0', 'As tall as the tags']);
  assert.deepEqual([field('emmy').disabled, field('emmy', 'range').disabled, caption('emmy')], [true, true, 'Upload an image to set its size']);

  const slider = field('oscar', 'range');
  slider.value = '42';
  slider.dispatchEvent(new h.window.Event('input', { bubbles: true }));
  assert.deepEqual([field('oscar').value, caption('oscar')], ['42', '42% of the poster\'s width'], 'the number follows a drag');
  await h.save();
  assert.equal(h.server.AwardsTagImageSizes ?? null, null, 'which is not stored until it ends');
  h.change(slider, '42');
  // Outside the range the server takes: the nearest size it does, or the tags' own.
  for (const [typed, kept] of [['7', '10'], ['80', '50'], ['3', '0'], ['', '0'], ['27', '27']]) {
    h.change(field('imdbTop250'), typed);
    assert.deepEqual([field('imdbTop250').value, field('imdbTop250', 'range').value], [kept, kept], `typed "${typed}"`);
  }
  h.change(h.$('input[name="jeTaAwardArrangement"][value="single"]'), true);
  await h.save();
  assert.deepEqual([h.server.AwardsTagImageSizes, h.server.AwardsTagImageArrangement], ['{"oscar":42,"imdbTop250":27}', 'single']);
  assert.equal(says(), 'The first award of the list that has an image and a size is large. The others stay small text tags.');

  const up = () => row('imdbTop250').querySelector('[data-move="-1"]');
  up().click();
  up().click();
  await h.save();
  assert.deepEqual([...h.server.AwardsTagsOrder], ['imdbTop250', 'oscar', 'emmy', 'letterboxdTop250', 'certifiedFresh']);
  assert.equal(up().disabled, true);
  assert.equal(h.window.document.activeElement, row('imdbTop250').querySelector('[data-move="1"]'), 'the focus stays with the moved award');
  assert.equal(field('imdbTop250').value, '27', 'which keeps its size');

  filter('oscar');
  assert.equal(card().querySelectorAll('[data-move], [name="jeTaAwardArrangement"]').length, 0, 'a part of the list cannot be ordered');
  assert.equal(field('oscar').value, '42');
  filter('');
  h.change(field('imdbTop250'), '0');
  h.change(field('oscar'), '0');
  await h.save();
  assert.equal(h.server.AwardsTagImageSizes, null);
});

test('the Groups tab\'s link opens the awards, which are closed until then', async t => {
  const { h, card, filter } = await open(t, {}, {}, { sections: ['colours', 'group-awards'] });
  const awards = () => card().querySelector('[data-qti-group="awards"]');
  assert.equal(awards().open, false);
  filter('4K');
  h.$('[data-je-goto="colours:tag-images-awards"]').click();
  await h.settle();
  assert.equal(awards().open, true);
  assert.equal(h.window.document.activeElement, awards().querySelector('summary'));
});

test('the link waits for the awards when the server has not listed them yet', async t => {
  let answer;
  const listed = new Promise((resolve) => { answer = resolve; });
  const h = setup(t, { url: COLOURS, sections: ['colours', 'group-awards'], routes: { '/JellyfinEnhanced/quality-tag-images': () => ({ Labels: [] }), '/JellyfinEnhanced/awards-tag-images': () => listed } });
  await h.settle();
  h.$('[data-je-goto="colours:tag-images-awards"]').click();
  answer({ Labels: structuredClone(AWARDS) });
  for (let i = 0; i < 50 && !h.$('[data-qti-group="awards"]'); i++) await h.settle();
  assert.equal(h.$('[data-qti-group="awards"]').open, true);
  assert.equal(h.window.document.activeElement, h.$('[data-qti-group="awards"] summary'));
});
