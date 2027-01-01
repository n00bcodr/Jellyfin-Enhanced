import test from 'node:test';
import assert from 'node:assert/strict';
import { deferred, plain } from '../../../helpers/harness.mjs';
import { boot as ownBoot, sharedAdminPage } from '../../../helpers/admin-tags-page.mjs';
import { liveFixture } from '../../../helpers/live.mjs';
import { advance } from '../../../helpers/runtime/clock.mjs';

// The Media Tags admin page's Server tab: export and import of the server
// settings and the presets offered to users (admintags/sections/portable.js),
// with the real page core, every section module and the settings panel's
// dialogs, over a mocked server.

/** The configuration the page reads (the fields the sections need). */
const BASE = {
  QualityTagsEnabled: true, GenreTagsEnabled: false, LanguageTagsEnabled: false, RatingTagsEnabled: true, AgeRatingTagsEnabled: false, StatusTagsEnabled: true, PeopleTagsEnabled: false,
  AwardsTagsEnabled: false, AwardsTagsPosition: 'top-left', AwardsTagsImdbList: 'owner/imdb', AwardsTagsLetterboxdList: 'owner/letterboxd', AwardsTagsRefreshHours: 24, AwardsTagImageSizes: null, AwardsTagImageArrangement: 'stack',
  LogoTagsEnabled: false, LogoTagsPosition: 'bottom-left', LogoTagsMovieMode: 'provider', LogoTagsSeriesMode: 'network', LogoTagsRegion: '', LogoTagsMaxLogos: 1,
  CustomTagsEnabled: false, CustomTagsPosition: 'top-left', CustomTagRules: [],
  QualityTagsPosition: 'top-left', GenreTagsPosition: 'top-right', LanguageTagsPosition: 'bottom-left', RatingTagsPosition: 'bottom-right', AgeRatingTagsPosition: 'bottom-right', StatusTagsPosition: 'top-right',
  ResolutionTagOrder: 1, SourceTagOrder: 2, DynamicRangeTagOrder: 3, SpecialFormatTagOrder: 4, VideoCodecTagOrder: 5, AudioInfoTagOrder: 6, EditionTagOrder: 7,
  LanguageTagsPriority: '', LanguageTagsStyle: 'flags', LanguageTagsCountBadge: 'off', RatingTagsSources: null, RatingTagsMinScore: 0,
  StatusTagsJustAddedDays: 7, StatusTagsNewReleaseDays: 30,
  TagLayout: 'corners', TagLabelDensity: 'full', TagScale: 'default', TagGap: 'default', TagEdgeSpacing: 'default', TagLayouts: null, TagGroupOrder: null, TagGroupCaps: null, TagLookRules: null, TagShapeOverrides: null,
  TagStylesEnabled: true, TagStyleTarget: 'both', TagStyleOverrides: '', TagStylePreset: 'default', TagStylesAllowUserPreset: false,
  TagCacheServerMode: true, TagCacheExcludeLibraries: false, TagCacheExcludedLibraryIds: '', TagsCacheTtlDays: 30,
  NativePosterTagsEnabled: false, NativePosterTagsWebClientNames: '', TagOfferedPresets: '',
  CustomTagRuleKey: 'secret-key', DevMode: false,
};

const catalog = { presets: ['default'], age: [], groups: { quality: [], ageRating: [], rating: [], genre: [], status: [], language: [] }, palettes: { default: {} } };
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const PORTABLE = 'enhanced/settingspanel/ui-panel-tag-portable.js';
const { boot } = sharedAdminPage({ modules: [PORTABLE] });
/** The Server tab's cards, and the sections that own the other fields these tests edit and import. */
const SECTIONS = ['server-portable', 'server-presets', 'layout-look', 'layout-display', 'badges-windows'];

/**
 * The page on its Server tab over a mocked server.
 * @param {import('node:test').TestContext} t
 * @param {{config?: object, confirm?: boolean, adminPreview?: (doc: object) => object, userPreview?: (doc: object) => object}} [options]
 */
function setup(t, { config = {}, confirm = true, adminPreview, userPreview, sections = SECTIONS, own = false, live, pluginConfig, catalog: catalogAnswer = catalog } = {}) {
  const server = structuredClone({ ...BASE, ...config });
  const patches = [];
  const requests = [];
  const copies = [];
  const confirms = [];
  // failSave: the next field saves fail (an error other than a conflict).
  // saveGate: a promise each field save waits for before it writes (a save on its way).
  // configGate: the same for the answer of a configuration read (taken when it was asked).
  const flags = { failSave: false, saveGate: null, configGate: null, configReads: 0 };
  const h = (own ? ownBoot : boot)(t, {
    server, sections, ...(own && { modules: [PORTABLE] }),
    url: 'http://jellyfin.test/web/index.html#/configurationpage?name=Jellyfin%20Enhanced&jeSection=media-tags&tab=server',
    apiClient: {
      getJSON: async () => [],
      getPluginConfiguration: async () => { const answer = structuredClone(server); flags.configReads++; if (flags.configGate) await flags.configGate; return answer; },
      ajax: async (request) => {
        const path = new URL(request.url).pathname;
        const body = request.data ? JSON.parse(request.data) : null;
        requests.push({ type: request.type, path, body });
        if (path.endsWith('/admin/configuration')) {
          patches.push(structuredClone(body));
          if (flags.saveGate) await flags.saveGate;
          if (flags.failSave) throw { status: 500 };
          const conflicts = {};
          for (const [key, before] of Object.entries(body.Expected || {})) if (!same(server[key], before) && !same(server[key], body.Changes[key])) conflicts[key] = server[key];
          if (Object.keys(conflicts).length) throw { status: 409, json: async () => ({ conflicts }) };
          Object.assign(server, structuredClone(body.Changes));
          return { values: structuredClone(body.Changes) };
        }
        if (path.endsWith('/admin/media-tags/export')) {
          const settings = Object.fromEntries(Object.entries(server).filter(([k]) => !['CustomTagRuleKey', 'DevMode'].includes(k)));
          return { v: 1, kind: 'je-media-tags-admin', settings };
        }
        if (path.endsWith('/admin/media-tags/preview')) {
          if (adminPreview) return adminPreview(body);
          const changes = Object.entries(body.settings).filter(([k, v]) => k in server && !same(server[k], v)).map(([field, to]) => ({ field, from: server[field], to }));
          return { kind: body.kind, v: 1, imported: body.settings, changes, skipped: [] };
        }
        if (path.endsWith('/media-tags/export')) return { v: 1, kind: 'je-media-tags-user', settings: { TagLayout: 'bands', TagScale: 'larger' } };
        if (path.endsWith('/media-tags/preview')) {
          if (userPreview) return userPreview(body);
          return { kind: body.kind, v: 1, name: body.name ?? null, description: body.description ?? null, imported: body.settings, changes: [], skipped: [] };
        }
        if (path.endsWith('/tag-styles/catalog')) return catalogAnswer;
        if (path.endsWith('/tag-cache/summary')) return { enabled: true, entries: 0, lastModified: 0, rebuilding: false };
        if (path.endsWith('/Localization/Cultures')) return [];
        return null;
      },
    },
  });
  h.JE.saveUserSettings = async () => {};
  if (pluginConfig) {
    const previousPluginConfig = h.JE.pluginConfig;
    h.JE.pluginConfig = structuredClone(pluginConfig);
    h.cleanup.push(() => { h.JE.pluginConfig = previousPluginConfig; });
  }
  if (live) {
    h.JE.live = live;
    h.cleanup.push(() => { delete h.JE.live; });
  }
  Object.defineProperty(h.window.navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { copies.push(text); } } });
  const root = h.document.getElementById('jeTaRoot');
  const ctx = h.A.createPage(root, structuredClone(server), { confirm: (text, title) => { confirms.push(text); return confirm; } });
  h.cleanup.push(() => ctx.dispose());
  const settle = () => advance(0);
  const $ = (sel) => root.querySelector(sel);
  const click = (el) => { assert.ok(el, 'control exists'); el.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true })); };
  const dialog = () => root.querySelector('.je-pt-dialog');
  const action = (name) => dialog()?.querySelector(`[data-pt-action="${name}"]`);
  const paste = (text) => { dialog().querySelector('[data-pt-paste]').value = text; };
  return { ...h, ctx, root, server, flags, patches, requests, copies, confirms, settle, $, click, dialog, action, paste, status: () => dialog()?.querySelector('.je-pt-status').textContent };
}

test('the Server tab has the import and export block and the offered presets, declared as a page field', async t => {
  const h = setup(t);
  assert.equal(h.root.dataset.tab, 'server');
  const portable = h.$('[data-section="server-portable"]');
  const presets = h.$('[data-section="server-presets"]');
  assert.ok(portable.querySelector('#jeTaExport') && portable.querySelector('#jeTaImport'));
  assert.ok(presets.querySelector('#jeTaOfferMine') && presets.querySelector('#jeTaOfferImport'));
  assert.ok(h.A.pageFields().has('TagOfferedPresets'));
  assert.match(presets.textContent, /0 of 20 offered/);
  assert.match(presets.textContent, /No presets offered yet\./);
});

test('export saves pending edits first and shows the server document, without secrets', async t => {
  const h = setup(t);
  h.ctx.set('TagsHideOnHover', true);
  h.click(h.$('#jeTaExport'));
  await h.settle();
  assert.deepEqual(h.patches.map((p) => Object.keys(p.Changes)), [['TagsHideOnHover']], 'the pending edit was saved before the export was read');
  const document = JSON.parse(h.dialog().querySelector('textarea').value);
  assert.equal(document.kind, 'je-media-tags-admin');
  assert.equal(document.settings.TagsHideOnHover, true);
  assert.equal(document.settings.CustomTagRuleKey, undefined);
  assert.match(h.dialog().textContent, /names libraries, titles, collections, apps and lists of this server/, 'before it is given to others');
  h.click(h.action('copy'));
  await h.settle();
  assert.equal(JSON.parse(h.copies[0]).kind, 'je-media-tags-admin');
});

test('export refuses while a pending edit is refused by a conflict, and exports it once settled', async t => {
  const h = setup(t);
  h.ctx.set('TagLayout', 'bands');
  h.server.TagLayout = 'minimal'; // another administrator saved the layout meanwhile
  h.click(h.$('#jeTaExport'));
  await h.settle();
  assert.equal(h.A.pendingState().state, 'conflict');
  assert.ok(!h.requests.some((r) => r.path.endsWith('/admin/media-tags/export')), 'the stored settings were not read');
  assert.equal(h.dialog().querySelector('textarea'), null, 'no document is offered');
  assert.equal(h.action('download'), null);
  assert.equal(h.status(), 'Not exported: changes on this page are not saved yet. Retry the save, or choose Keep mine or Take theirs, then export again.');
  // Keep mine, then export again: the document has this page's value.
  h.click(h.$('#jeTaSaved [data-je-keep]'));
  await h.ctx.flush();
  h.click(h.$('#jeTaExport'));
  await h.settle();
  assert.equal(JSON.parse(h.dialog().querySelector('textarea').value).settings.TagLayout, 'bands');
});

test('export refuses while a pending edit failed to save, and exports after a successful retry', async t => {
  const h = setup(t);
  h.expectConsoleError(/could not save the Media Tags settings/);
  h.flags.failSave = true;
  h.ctx.set('TagsHideOnHover', true);
  h.click(h.$('#jeTaExport'));
  await h.settle();
  assert.equal(h.A.pendingState().state, 'error');
  assert.ok(!h.requests.some((r) => r.path.endsWith('/admin/media-tags/export')));
  assert.equal(h.action('download'), null);
  assert.equal(h.status(), 'Not exported: changes on this page are not saved yet. Retry the save, or choose Keep mine or Take theirs, then export again.');
  h.flags.failSave = false;
  h.click(h.$('#jeTaExport'));
  await h.settle();
  assert.equal(JSON.parse(h.dialog().querySelector('textarea').value).settings.TagsHideOnHover, true);
});

test('import previews, confirms and writes the changed fields through the locked patch with the values read; Undo restores them', async t => {
  const h = setup(t);
  h.click(h.$('#jeTaImport'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-admin', settings: { TagLayout: 'bands', StatusTagsJustAddedDays: 9, QualityTagsEnabled: true } }));
  h.click(h.action('next'));
  await h.settle();
  assert.deepEqual(Array.from(h.dialog().querySelectorAll('.je-pt-change .je-pt-field'), (el) => el.textContent), ['Default layout', 'Just added'], 'the names the tab itself gives them');
  h.click(h.action('apply'));
  await h.settle();
  assert.equal(h.confirms.length, 1, 'asked first');
  assert.deepEqual(plain(h.patches.at(-1)), { Changes: { TagLayout: 'bands', StatusTagsJustAddedDays: 9 }, Expected: { TagLayout: 'corners', StatusTagsJustAddedDays: 7 } });
  assert.equal(h.server.TagLayout, 'bands');
  assert.equal(h.dialog(), null);
  const snack = h.root.querySelector('.je-ta-snack');
  assert.match(snack.textContent, /2 server settings changed/);
  h.click(snack.querySelector('button'));
  await h.ctx.flush();
  await h.settle();
  assert.deepEqual(plain(h.patches.at(-1)), { Changes: { TagLayout: 'corners', StatusTagsJustAddedDays: 7 }, Expected: { TagLayout: 'bands', StatusTagsJustAddedDays: 9 } });
  assert.equal(h.server.TagLayout, 'corners');
});

/** Import a server document through the dialog; `undo()` then presses Undo. */
async function importServer(h, settings) {
  h.click(h.$('#jeTaImport'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-admin', settings }));
  h.click(h.action('next'));
  await h.settle();
  h.click(h.action('apply'));
  await h.settle();
  return { async undo() { h.click(h.root.querySelector('.je-ta-snack button')); await h.ctx.flush(); await h.settle(); } };
}

test('Undo of an import takes back each part of it, and leaves each part that was changed on the page after it', async t => {
  const itemLook = (ItemId, Layout, LockedAt) => ({ ItemId, Layout, Density: 'full', LockedAt });
  const h = setup(t, {
    sections: ['server-portable', 'layout-look', 'layout-groups', 'layout-shapes', 'group-genre', 'rules', 'item-looks'],
    config: { TagGap: 'tight', TagGroupCaps: { Genre: 1 }, TagLayouts: { Corners: null, Bands: { Groups: [{ Group: 'quality', Slot: 'bottom' }] } }, TagLookItemOverrides: [itemLook('a'.repeat(32), 'caption', 3)] },
  });
  const last = await importServer(h, {
    TagLayout: 'bands', TagGap: 'roomy', TagGroupCaps: { Genre: 2, Language: 2 }, TagLayouts: { Bands: { Groups: [{ Group: 'genre', Slot: 'top' }, { Group: 'language', Slot: 'top' }] } },
    TagShapeOverrides: { Landscape: { Layout: 'bands' }, List: null }, TagGroupScopes: { Genre: { Episodes: false } }, TagLookItemOverrides: [itemLook('b'.repeat(32), 'bands', 5)],
  });
  h.click(h.$('#tagGroupAdminRows .je-ta-lrow[data-group="language"] [data-act="cap"][data-dir="1"]'));
  h.click(h.$('#tagGroupAdminRows .je-ta-lrow[data-group="language"] [data-slot="bottom"]'));
  h.change(h.$('#tagShapeListDefault'), 'recommended');
  h.change(h.$('[data-je-scope-admin="genre"][data-je-scope="movies"]'), false);
  h.ctx.setMany({ TagLookItemOverrides: [itemLook('c'.repeat(32), 'minimal', 9), ...h.ctx.config.TagLookItemOverrides] });
  await h.ctx.flush();
  const list = plain(h.server.TagShapeOverrides.List);
  assert.ok(list, 'the choice for list rows is stored');
  await last.undo();
  const { TagLayout, TagGap, TagGroupCaps, TagLayouts, TagShapeOverrides, TagGroupScopes, TagLookItemOverrides } = plain(h.server);
  assert.deepEqual({ TagLayout, TagGap, TagGroupCaps, TagShapeOverrides, TagGroupScopes }, { TagLayout: 'corners', TagGap: 'tight', TagGroupCaps: { Genre: 1, Language: 3 }, TagShapeOverrides: { List: list }, TagGroupScopes: { Genre: { Movies: false } } });
  assert.deepEqual(TagLayouts.Bands.Groups.map((g) => `${g.Group} ${g.Slot}`).sort(), ['language bottom', 'quality bottom']);
  assert.deepEqual(TagLookItemOverrides.map((o) => o.ItemId[0]).sort(), ['a', 'c']);
  assert.equal(h.$('#tagGroupAdminRows .je-ta-lrow[data-group="language"] output').textContent.trim(), '3', 'and shown');
});

test('Undo of an import keeps a later look of one title only where the full list has room for it beside the ones from before', async t => {
  const looks = (first, n) => Array.from({ length: n }, (_, i) => ({ ItemId: (first + i).toString(16).padStart(32, '0'), Layout: 'caption', Density: 'full', LockedAt: 1000 - i }));
  for (const [stored, kept] of [[500, 0], [499, 1]]) {
    const h = setup(t, { sections: ['server-portable', 'rules', 'item-looks'], config: { TagLookItemOverrides: looks(1, stored) } });
    const last = await importServer(h, { TagLookItemOverrides: looks(1001, 500) });
    h.ctx.setMany({ TagLookItemOverrides: h.server.TagLookItemOverrides.map((look, i) => (i < 2 ? { ...look, Layout: 'bands' } : look)) });
    await h.ctx.flush();
    await last.undo();
    const after = h.server.TagLookItemOverrides;
    assert.deepEqual([after.length, after.filter((look) => look.Layout === 'caption').length], [500, stored], 'every look from before is back, and the server takes the list');
    assert.equal(after.filter((look) => look.Layout === 'bands').length, kept);
  }
});

test('Undo of an import hides a group again that the import had shown, also when nothing else is hidden any more', async t => {
  const hidden = (Group) => ({ Corners: { Groups: [{ Group, Slot: 'off' }] } });
  const h = setup(t, { sections: ['server-portable', 'layout-groups'], config: { TagLayouts: hidden('genre') } });
  const last = await importServer(h, { TagLayouts: hidden('language') });
  h.click(h.$('#tagGroupAdminRows .je-ta-lrow[data-group="language"] [data-slot="tl"]'));
  await h.ctx.flush();
  assert.equal(h.server.TagLayouts, null, 'the page stores Hidden only');
  await last.undo();
  assert.deepEqual([plain(h.server.TagLayouts), h.server.LanguageTagsPosition], [hidden('genre'), 'top-left']);
});

test('Undo of an import leaves another value chosen after it', async t => {
  const h = setup(t, { sections: [...SECTIONS, 'rules'], config: { TagLookRules: [{ Id: 'old', Enabled: true, When: [{ Field: 'type', Value: 'Movie' }], Layout: 'bands' }] } });
  const last = await importServer(h, { TagLayout: 'bands', StatusTagsJustAddedDays: 9, TagLookRules: [] });
  h.ctx.set('TagLayout', 'caption');
  await h.ctx.flush();
  await last.undo();
  assert.deepEqual([h.server.TagLayout, h.server.StatusTagsJustAddedDays, h.server.TagLookRules.map((r) => r.Id)], ['caption', 7, ['old']]);
});

test('a field another administrator changed meanwhile waits for Keep mine / Take theirs; the others save', async t => {
  const h = setup(t);
  h.click(h.$('#jeTaImport'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-admin', settings: { TagLayout: 'bands', TagGap: 'roomy' } }));
  h.click(h.action('next'));
  await h.settle();
  // Someone else saved the layout after this page read it.
  h.server.TagLayout = 'minimal';
  h.click(h.action('apply'));
  await h.settle();
  assert.equal(h.server.TagLayout, 'minimal', 'their value is kept');
  assert.equal(h.patches[0].Expected.TagLayout, 'corners', 'the import expected what this page read');
  assert.equal(h.server.TagGap, 'roomy', 'the field nobody else touched is saved');
  assert.equal(h.status(), 'Another administrator changed some of these settings meanwhile: choose Keep mine or Take theirs at the top of the page. The other settings were saved.');
  assert.equal(h.$('#jeTaSaved').dataset.state, 'conflict', 'the page offers Keep mine / Take theirs');
  // Keep mine: the imported layout is saved over theirs.
  h.click(h.$('#jeTaSaved [data-je-keep]'));
  await h.ctx.flush();
  assert.equal(h.server.TagLayout, 'bands');
});

test('import after another administrator changed a field this page never edited writes every listed change, and Undo restores theirs', async t => {
  const h = setup(t);
  await h.settle();
  // Another administrator (or another tab) saved the layout after this page read it.
  h.server.TagLayout = 'bands';
  h.click(h.$('#jeTaImport'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-admin', settings: { TagLayout: 'corners', StatusTagsJustAddedDays: 9 } }));
  h.click(h.action('next'));
  await h.settle();
  assert.deepEqual(Array.from(h.dialog().querySelectorAll('.je-pt-change .je-pt-field'), (el) => el.textContent), ['Default layout', 'Just added']);
  const n = h.patches.length;
  h.click(h.action('apply'));
  await h.settle();
  assert.deepEqual(plain(h.patches.slice(n)), [{ Changes: { TagLayout: 'corners', StatusTagsJustAddedDays: 9 }, Expected: { TagLayout: 'bands', StatusTagsJustAddedDays: 7 } }], 'both listed changes are written');
  assert.equal(h.server.TagLayout, 'corners');
  assert.equal(h.server.StatusTagsJustAddedDays, 9);
  assert.equal(h.dialog(), null);
  assert.equal(h.A.pendingState().state, 'saved');
  assert.equal(h.ctx.config.TagLayout, 'corners');
  const snack = h.root.querySelector('.je-ta-snack');
  assert.match(snack.textContent, /2 server settings changed/);

  h.click(snack.querySelector('button'));
  await h.ctx.flush();
  await h.settle();
  assert.deepEqual(plain(h.patches.at(-1)), { Changes: { TagLayout: 'bands', StatusTagsJustAddedDays: 7 }, Expected: { TagLayout: 'corners', StatusTagsJustAddedDays: 9 } }, 'Undo puts back the value before the import');
  assert.equal(h.server.TagLayout, 'bands');
});

test('import: a field changed by another administrator to another value after the preview is a conflict, not a skipped change', async t => {
  const h = setup(t);
  await h.settle();
  h.server.TagLayout = 'bands';
  h.click(h.$('#jeTaImport'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-admin', settings: { TagLayout: 'corners', StatusTagsJustAddedDays: 9 } }));
  h.click(h.action('next'));
  await h.settle();
  // Changed again after the preview.
  h.server.TagLayout = 'minimal';
  h.click(h.action('apply'));
  await h.settle();
  assert.equal(h.server.TagLayout, 'minimal', 'their value is kept');
  assert.equal(h.server.StatusTagsJustAddedDays, 9);
  assert.equal(h.status(), 'Another administrator changed some of these settings meanwhile: choose Keep mine or Take theirs at the top of the page. The other settings were saved.');
  assert.equal(h.A.pendingState().state, 'conflict');
});

test('import saves an edit still on its way before the preview, so the document\'s value of that field is applied', async t => {
  const h = setup(t);
  let release;
  h.flags.saveGate = new Promise((r) => { release = r; });
  h.ctx.set('TagLayout', 'bands');
  const saving = h.ctx.flush();
  h.click(h.$('#jeTaImport'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-admin', settings: { TagLayout: 'corners', StatusTagsJustAddedDays: 9 } }));
  h.click(h.action('next'));
  await h.settle();
  assert.ok(!h.requests.some((r) => r.path.endsWith('/admin/media-tags/preview')), 'no preview while the save is on its way');
  h.flags.saveGate = null;
  release();
  await saving;
  await h.settle();
  assert.equal(h.server.TagLayout, 'bands');
  assert.deepEqual(Array.from(h.dialog().querySelectorAll('.je-pt-change .je-pt-field'), (el) => el.textContent), ['Default layout', 'Just added'], 'compared with the saved edit');
  h.click(h.action('apply'));
  await h.settle();
  assert.equal(h.server.TagLayout, 'corners', 'the document\'s layout');
  assert.equal(h.server.StatusTagsJustAddedDays, 9);
  assert.equal(h.dialog(), null);
  assert.equal(h.A.pendingState().state, 'saved');
});

test('import refuses while an edit failed to save, and previews and applies after a successful retry', async t => {
  const h = setup(t);
  h.expectConsoleError(/could not save the Media Tags settings/);
  h.flags.failSave = true;
  h.ctx.set('TagLayout', 'bands');
  await h.ctx.flush();
  assert.equal(h.A.pendingState().state, 'error');
  h.click(h.$('#jeTaImport'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-admin', settings: { TagLayout: 'corners', StatusTagsJustAddedDays: 9 } }));
  h.click(h.action('next'));
  await h.settle();
  assert.ok(!h.requests.some((r) => r.path.endsWith('/admin/media-tags/preview')), 'not previewed against settings the page does not show');
  assert.equal(h.status(), 'Not previewed: changes on this page are not saved yet. Retry the save, or choose Keep mine or Take theirs, then preview again.');
  assert.equal(h.action('apply'), null);
  h.flags.failSave = false;
  h.click(h.action('next'));
  await h.settle();
  assert.equal(h.server.TagLayout, 'bands', 'the retained edit was saved first');
  h.click(h.action('apply'));
  await h.settle();
  assert.equal(h.server.TagLayout, 'corners');
  assert.equal(h.server.StatusTagsJustAddedDays, 9);
  assert.equal(h.A.pendingState().state, 'saved');
});

test('import: an edit on the page after the preview to a field the document sets shows the preview again instead of applying', async t => {
  const h = setup(t);
  h.click(h.$('#jeTaImport'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-admin', settings: { TagLayout: 'corners', StatusTagsJustAddedDays: 9 } }));
  h.click(h.action('next'));
  await h.settle();
  assert.deepEqual(Array.from(h.dialog().querySelectorAll('.je-pt-change .je-pt-field'), (el) => el.textContent), ['Just added'], 'the layout is already corners');
  h.ctx.set('TagLayout', 'bands');
  h.click(h.action('apply'));
  await h.settle();
  assert.equal(h.server.TagLayout, 'bands', 'the edit was saved first');
  assert.equal(h.server.StatusTagsJustAddedDays, 7, 'nothing applied from the old preview');
  assert.equal(h.status(), 'Settings on this page changed since the preview. This is the preview again: check it, then apply.');
  assert.deepEqual(Array.from(h.dialog().querySelectorAll('.je-pt-change .je-pt-field'), (el) => el.textContent), ['Default layout', 'Just added']);
  h.click(h.action('apply'));
  await h.settle();
  assert.equal(h.server.TagLayout, 'corners');
  assert.equal(h.server.StatusTagsJustAddedDays, 9);
});

test('declining the confirmation or a refused document writes nothing', async t => {
  const h = setup(t, { confirm: false, adminPreview: () => ({ kind: 'je-media-tags-admin', v: 1, imported: {}, changes: [{ field: 'TagLayout', from: 'corners', to: 'bands' }], skipped: [{ field: 'CustomTagRuleKey', reason: 'secret', detail: null }, { field: 'DevMode', reason: 'unknown', detail: null }] }) });
  h.click(h.$('#jeTaImport'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-admin', settings: { TagLayout: 'bands', CustomTagRuleKey: 'x', DevMode: true } }));
  h.click(h.action('next'));
  await h.settle();
  const reasons = Array.from(h.dialog().querySelectorAll('.je-pt-skip .je-pt-reason'), (el) => el.textContent.trim());
  assert.deepEqual(reasons, ['tag_portable_skip_secret', 'tag_portable_skip_unknown']);
  h.click(h.action('apply'));
  await h.settle();
  assert.equal(h.patches.length, 0);
  assert.equal(h.server.CustomTagRuleKey, 'secret-key');
});

test('a file over the size limit is called too large: refused by a proxy, or longer than the server reads', async t => {
  const page = () => { throw { status: 413, json: async () => { throw new SyntaxError('<html>'); } }; };
  const h = setup(t, { adminPreview: page, userPreview: page });
  const document = (kind, length) => JSON.stringify({ v: 1, kind, name: 'Long', settings: { TagLayout: 'x'.repeat(length) } });
  // The server's own document may be 8 MiB, a preset for users as long as a user's document.
  for (const [button, kind, limit] of [['#jeTaImport', 'je-media-tags-admin', 8 * 1024 * 1024], ['#jeTaOfferImport', 'je-media-tags-preset', 64 * 1024]]) {
    const sent = () => h.requests.filter((r) => r.path.endsWith('/media-tags/preview')).length;
    h.click(h.$(button)); await h.settle();
    h.paste(document(kind, limit - 200)); h.click(h.action('next')); await h.settle();
    assert.equal(h.status(), 'tag_portable_error_too_large', `${button}: the proxy`);
    const before = sent(); assert.ok(before);
    h.paste(document(kind, limit)); h.click(h.action('next')); await h.settle();
    assert.equal(h.status(), 'tag_portable_error_too_large', `${button}: too long`);
    assert.equal(sent(), before, 'not sent: the server hangs up in the middle of it');
    h.click(h.action('cancel')); await h.settle();
  }
});

test('offered presets: offer one from a file, list it, share it and remove it, capped at 20', async t => {
  const h = setup(t);
  h.click(h.$('#jeTaOfferImport'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-preset', name: 'Family night', description: 'Big tags', settings: { TagScale: 'larger' } }));
  h.click(h.action('next'));
  await h.settle();
  assert.ok(h.requests.some((r) => r.path.endsWith('/user-settings/user-a/media-tags/preview')), 'checked with the settings save path validators');
  assert.equal(h.dialog().querySelector('#jeTaOfferName').value, 'Family night');
  h.click(h.action('offer'));
  await h.settle();
  const stored = JSON.parse(h.server.TagOfferedPresets);
  assert.equal(stored.length, 1);
  assert.match(stored[0].id, /^family-night-[a-z0-9]+$/);
  assert.deepEqual({ ...stored[0], id: 'x' }, { v: 1, kind: 'je-media-tags-preset', id: 'x', name: 'Family night', description: 'Big tags', settings: { TagScale: 'larger' } });
  assert.deepEqual(Object.keys(h.patches.at(-1).Changes), ['TagOfferedPresets']);
  const row = h.$('[data-offer-id]');
  assert.match(row.textContent, /Family night/);
  h.click(row.querySelector('[data-offer-action="share"]'));
  await h.settle();
  assert.equal(JSON.parse(h.copies[0]).name, 'Family night');
  h.click(h.$('[data-offer-id] [data-offer-action="remove"]'));
  await h.settle();
  await h.ctx.flush();
  assert.equal(h.server.TagOfferedPresets, '');
  assert.equal(h.$('[data-offer-id]'), null);

  // Twenty offered: no more can be added.
  const twenty = Array.from({ length: 20 }, (_, i) => ({ v: 1, kind: 'je-media-tags-preset', id: `p${i}`, name: `P${i}`, description: '', settings: { TagGap: 'tight' } }));
  h.ctx.set('TagOfferedPresets', JSON.stringify(twenty));
  assert.equal(h.$('#jeTaOfferMine').disabled, true);
  assert.equal(h.$('#jeTaOfferImport').disabled, true);
});

test('offered presets: Offer again after a failed save stores the preset once', async t => {
  const h = setup(t);
  h.expectConsoleError(/could not save the Media Tags settings/);
  h.click(h.$('#jeTaOfferImport'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-preset', name: 'Retry preset', settings: { TagLayout: 'bands' } }));
  h.click(h.action('next'));
  await h.settle();
  h.flags.failSave = true;
  h.click(h.action('offer'));
  await h.settle();
  assert.equal(h.status(), 'Not saved. Try again.');
  assert.equal(h.action('offer').disabled, false, 'Offer can be pressed again');
  h.flags.failSave = false;
  h.click(h.action('offer'));
  await h.settle();
  const stored = JSON.parse(h.server.TagOfferedPresets);
  assert.deepEqual(stored.map((p) => p.name), ['Retry preset']);
  assert.equal(h.dialog(), null);
  assert.equal(h.root.querySelectorAll('[data-offer-id]').length, 1);
  assert.match(h.$('[data-section="server-presets"]').textContent, /1 of 20 offered/);
});

test('offered presets: Offer again while the save is refused, then Keep mine, stores the preset once', async t => {
  const h = setup(t);
  h.click(h.$('#jeTaOfferImport'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-preset', name: 'Family night', settings: { TagScale: 'larger' } }));
  h.click(h.action('next'));
  await h.settle();
  // Another administrator offered one meanwhile.
  h.server.TagOfferedPresets = JSON.stringify([{ v: 1, kind: 'je-media-tags-preset', id: 'theirs-1', name: 'Theirs', description: '', settings: { TagGap: 'tight' } }]);
  h.click(h.action('offer'));
  await h.settle();
  assert.equal(h.A.pendingState().state, 'conflict');
  h.dialog().querySelector('#jeTaOfferName').value = 'Family night (big)';
  h.click(h.action('offer'));
  await h.settle();
  assert.equal(JSON.parse(h.ctx.config.TagOfferedPresets).length, 1, 'the pending list holds this dialog\'s preset once');
  h.click(h.$('#jeTaSaved [data-je-keep]'));
  await h.ctx.flush();
  const stored = JSON.parse(h.server.TagOfferedPresets);
  assert.deepEqual(stored.map((p) => p.name), ['Family night (big)']);
});

test('offer my settings uses the administrator\'s own export, and settings the server drops are shown', async t => {
  const h = setup(t, { userPreview: (doc) => ({ kind: doc.kind, v: 1, imported: { TagLayout: 'bands' }, changes: [], skipped: [{ field: 'TagScale', reason: 'invalid', detail: 'must be one of smaller, default, larger, largest' }] }) });
  h.click(h.$('#jeTaOfferMine'));
  await h.settle();
  assert.ok(h.requests.some((r) => r.path.endsWith('/user-settings/user-a/media-tags/export')));
  assert.deepEqual(Array.from(h.dialog().querySelectorAll('.je-pt-skip .je-pt-field'), (el) => el.textContent), ['Tag size']);
  h.click(h.action('offer'));
  await h.settle();
  assert.equal(h.status(), 'tag_portable_error_name', 'a name is required');
  h.dialog().querySelector('#jeTaOfferName').value = 'Admin look';
  h.click(h.action('offer'));
  await h.settle();
  assert.deepEqual(JSON.parse(h.server.TagOfferedPresets)[0].settings, { TagLayout: 'bands' });
});

// ── No "Loading" beside an error, and Retry, on every failure (opus R5 7) ──

/** The dialog's loading line is shown (by its text, not only its hook). */
const loadingShown = (h) => Array.from(h.dialog().querySelectorAll('.je-pt-hint'))
  .some((el) => el.textContent === 'Loading…' && !el.closest('[hidden]'));

test('offer my settings: a failed read of my settings hides the loading line and Retry reads them again', async t => {
  const h = setup(t);
  await h.settle();
  const ajax = h.window.ApiClient.ajax;
  let refuse = true;
  h.window.ApiClient.ajax = async (request) => {
    if (refuse && new URL(request.url).pathname.endsWith('/user-settings/user-a/media-tags/export')) throw { status: 500 };
    return ajax(request);
  };
  h.click(h.$('#jeTaOfferMine'));
  await h.settle();
  assert.equal(h.status(), 'Could not read the settings. Try again.');
  assert.equal(loadingShown(h), false, 'no "Loading" beside the error');
  assert.equal(h.document.activeElement, h.action('retry'), 'Retry in the same dialog');
  refuse = false;
  h.click(h.action('retry'));
  await h.settle();
  assert.ok(h.dialog().querySelector('#jeTaOfferName'), 'the name step');
});

test('offer my settings: a refused check hides the loading line and offers Retry', async t => {
  let refuse = true;
  const h = setup(t, { userPreview: (doc) => { if (refuse) throw { status: 500 }; return { kind: doc.kind, v: 1, imported: { TagLayout: 'bands' }, changes: [], skipped: [] }; } });
  await h.settle();
  h.click(h.$('#jeTaOfferMine'));
  await h.settle();
  assert.notEqual(h.status(), '');
  assert.equal(loadingShown(h), false);
  assert.equal(h.document.activeElement, h.action('retry'));
  refuse = false;
  h.click(h.action('retry'));
  await h.settle();
  assert.ok(h.dialog().querySelector('#jeTaOfferName'));
});

test('export: a failed read offers Retry in the same dialog, which exports', async t => {
  const h = setup(t);
  await h.settle();
  const ajax = h.window.ApiClient.ajax;
  let refuse = true;
  h.window.ApiClient.ajax = async (request) => {
    if (refuse && new URL(request.url).pathname.endsWith('/admin/media-tags/export')) throw { status: 500 };
    return ajax(request);
  };
  h.click(h.$('#jeTaExport'));
  await h.settle();
  assert.equal(h.status(), 'Could not read the settings. Try again.');
  assert.equal(loadingShown(h), false);
  assert.equal(h.document.activeElement, h.action('retry'));
  refuse = false;
  h.click(h.action('retry'));
  await h.settle();
  assert.equal(JSON.parse(h.dialog().querySelector('textarea').value).kind, 'je-media-tags-admin');
});

// ── Offer my settings after a failed save of my own settings (astra R5-3 = opus R5 2) ──

test('offer my settings stops when my own settings fail to save, offers nothing, and Retry offers what the panel shows', async t => {
  const h = setup(t, { own: true });
  await h.settle();
  h.JE.userConfig ||= {}; h.JE.userConfig.settingsRevision = 'fixture-loaded';
  h.load('enhanced/config.js');
  // The panel shows Minimal; the stored settings still say Bands.
  const stored = { TagLayout: 'bands', TagScale: 'larger' };
  h.JE.currentSettings = { tagLayout: 'minimal' };
  const ajax = h.window.ApiClient.ajax;
  let refuse = true;
  const posted = [];
  h.window.ApiClient.ajax = async (request) => {
    const path = new URL(request.url).pathname;
    if (request.type === 'POST' && path.endsWith('/settings-document')) {
      if (refuse) throw { status: 500 };
      // This page has no key converter loaded: the document is posted as the panel holds it.
      const body = JSON.parse(request.data).Settings;
      posted.push(body);
      stored.TagLayout = body.TagLayout ?? body.tagLayout;
      return { Revision: 'fixture-saved' };
    }
    if (path.endsWith('/user-settings/user-a/media-tags/export')) return { v: 1, kind: 'je-media-tags-user', settings: { ...stored } };
    return ajax(request);
  };
  h.click(h.$('#jeTaOfferMine'));
  await h.settle();
  assert.equal(h.status(), 'Not offered: your latest change to your own Media Tags settings is not saved yet. Check the connection, then try again.');
  assert.ok(!h.requests.some((r) => r.path.endsWith('/media-tags/export')), 'the stored settings are not read');
  assert.equal(h.dialog().querySelector('#jeTaOfferName'), null, 'no name step');
  assert.equal(h.document.activeElement, h.action('retry'));
  assert.equal(h.server.TagOfferedPresets, '', 'nothing offered');

  refuse = false;
  h.click(h.action('retry'));
  await h.settle();
  assert.equal(posted.at(-1).tagLayout, 'minimal');
  h.dialog().querySelector('#jeTaOfferName').value = 'My current layout';
  h.click(h.action('offer'));
  await h.settle();
  assert.equal(JSON.parse(h.server.TagOfferedPresets)[0].settings.TagLayout, 'minimal', 'the offered preset is what the panel shows');
});

test('offer my settings: a page view closed while my settings save posts nothing for it', async t => {
  const h = setup(t);
  await h.settle();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  h.JE.saveUserSettings = async () => { await gate; };
  h.click(h.$('#jeTaOfferMine'));
  await h.settle();
  h.ctx.dispose();
  release();
  await h.settle();
  assert.ok(!h.requests.some((r) => r.path.endsWith('/user-settings/user-a/media-tags/export')), 'no read for a view that ended');
});

// ── A field another administrator cleared (astra R5-4 = opus R5 1) ────

test('import after another administrator cleared a field (omitted by the configuration API) writes that listed change too', async t => {
  const h = setup(t, { sections: [...SECTIONS, 'layout-groups'],
    config: { TagGroupCaps: { Quality: 2 } },
    // As PreviewAdmin compares: from the stored value, null when unset.
    adminPreview: (doc) => ({ kind: doc.kind, v: 1, imported: doc.settings, skipped: [],
      changes: Object.entries(doc.settings).filter(([k, v]) => !same(h.server[k], v)).map(([field, to]) => ({ field, from: h.server[field] ?? null, to })) }),
  });
  await h.settle();
  delete h.server.TagGroupCaps; // reset elsewhere: the API omits the null value
  h.click(h.$('#jeTaImport'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-admin', settings: { TagGroupCaps: { Quality: 2 }, StatusTagsJustAddedDays: 9 } }));
  h.click(h.action('next'));
  await h.settle();
  assert.deepEqual(Array.from(h.dialog().querySelectorAll('.je-pt-change .je-pt-field'), (el) => el.textContent), ['Group placement', 'Just added']);
  assert.equal(h.ctx.config.TagGroupCaps, null, 'the page read the cleared field as cleared');
  const n = h.patches.length;
  h.click(h.action('apply'));
  await h.settle();
  assert.deepEqual(plain(h.patches.slice(n)), [{ Changes: { TagGroupCaps: { Quality: 2 }, StatusTagsJustAddedDays: 9 }, Expected: { TagGroupCaps: null, StatusTagsJustAddedDays: 7 } }], 'both listed changes are written');
  assert.deepEqual(h.server.TagGroupCaps, { Quality: 2 });
  assert.equal(h.server.StatusTagsJustAddedDays, 9);
  assert.equal(h.dialog(), null);
});

test('import Apply writes a listed change against the value the preview compared, even when the page\'s copy already equals the new value', async t => {
  // The server changed the layout between the page's read and the preview: the preview says bands → corners.
  const h = setup(t, { adminPreview: (doc) => ({ kind: doc.kind, v: 1, imported: doc.settings, skipped: [], changes: [{ field: 'TagLayout', from: 'bands', to: 'corners' }] }) });
  await h.settle();
  h.click(h.$('#jeTaImport'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-admin', settings: { TagLayout: 'corners' } }));
  h.click(h.action('next'));
  await h.settle();
  h.server.TagLayout = 'bands';
  assert.equal(h.ctx.config.TagLayout, 'corners');
  const n = h.patches.length;
  h.click(h.action('apply'));
  await h.settle();
  assert.deepEqual(plain(h.patches.slice(n)), [{ Changes: { TagLayout: 'corners' }, Expected: { TagLayout: 'bands' } }], 'sent with the compared value as Expected');
  assert.equal(h.server.TagLayout, 'corners');
});

test('a full configuration read again clears a page field the server omits, but keeps an edit not saved yet', async t => {
  const h = setup(t, { sections: [...SECTIONS, 'layout-groups', 'layout-shapes'], config: { TagGroupCaps: { Quality: 2 }, TagShapeOverrides: { Landscape: { Layout: 'bands' } } } });
  await h.settle();
  let release;
  h.flags.saveGate = new Promise((resolve) => { release = resolve; });
  h.ctx.set('TagShapeOverrides', { Landscape: { Layout: 'minimal' } });
  const fresh = structuredClone(h.server);
  delete fresh.TagGroupCaps;
  delete fresh.TagShapeOverrides;
  h.ctx.reload(fresh);
  assert.equal(h.ctx.config.TagGroupCaps, null, 'cleared on the server');
  assert.deepEqual(h.ctx.config.TagShapeOverrides, { Landscape: { Layout: 'minimal' } }, 'the pending edit is kept');
  h.flags.saveGate = null;
  release();
  await h.ctx.flush();
});

// ── The Undo snackbar hands focus on when it goes (astra R6-3) ───────

test('Undo of an import used with the keyboard hands focus to Import; a replaced bar never steals focus moved elsewhere', async t => {
  const h = setup(t);
  await h.settle();
  h.click(h.$('#jeTaImport'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-admin', settings: { TagLayout: 'bands' } }));
  h.click(h.action('next'));
  await h.settle();
  h.click(h.action('apply'));
  await h.settle();
  assert.equal(h.server.TagLayout, 'bands');
  const undo = h.$('.je-ta-snack button');
  undo.focus();
  assert.equal(h.document.activeElement, undo);
  h.click(undo);
  assert.equal(undo.isConnected, false);
  assert.equal(h.document.activeElement, h.$('#jeTaImport'), 'focus on Import, not dropped to the page');
  await h.ctx.flush();
  await h.settle();
  assert.equal(h.server.TagLayout, 'corners');

  // The same removal replaces a bar: focus in it moves to a control on the page...
  h.ctx.snack('first', () => {});
  h.$('.je-ta-snack button').focus();
  h.ctx.snack('second');
  assert.notEqual(h.document.activeElement, h.document.body, 'not dropped to the page');
  assert.ok(h.root.contains(h.document.activeElement));
  // ...and focus the user moved away stays where it is.
  h.ctx.snack('third', () => {});
  const elsewhere = h.$('#jeTaImport');
  elsewhere.focus();
  h.ctx.snack('fourth');
  assert.equal(h.document.activeElement, elsewhere);
});

/** An import of one setting up to its confirmed Apply; its reload of the settings then waits for `gate`. */
async function applyImport(h, gate) {
  h.click(h.$('#jeTaImport'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-admin', settings: { StatusTagsJustAddedDays: 9 } }));
  h.click(h.action('next'));
  await h.settle();
  const reads = h.flags.configReads;
  h.flags.configGate = gate.promise;
  h.click(h.action('apply'));
  await h.settle();
  assert.equal(h.server.StatusTagsJustAddedDays, 9, 'imported');
  assert.equal(h.flags.configReads, reads + 1, 'the page is reading the settings again');
}

test('an edit made and saved while the page reads its settings again after an import, or after its Undo, stays', async t => {
  const h = setup(t);
  const afterImport = deferred();
  await applyImport(h, afterImport);
  h.ctx.set('TagLayout', 'bands');
  assert.equal(await h.ctx.flush(), true);
  afterImport.resolve();
  await h.settle();
  assert.equal(h.server.TagLayout, 'bands');
  assert.equal(h.ctx.config.TagLayout, 'bands', 'the page shows what the server holds');

  const afterUndo = deferred();
  const reads = h.flags.configReads;
  h.flags.configGate = afterUndo.promise;
  h.click(h.$('.je-ta-snack button'));
  await h.ctx.flush();
  await h.settle();
  assert.equal(h.flags.configReads, reads + 1, 'read again after the undo');
  h.ctx.set('TagScale', 'larger');
  assert.equal(await h.ctx.flush(), true);
  afterUndo.resolve();
  await h.settle();
  assert.equal(h.ctx.config.TagScale, 'larger');
  assert.equal(h.ctx.config.StatusTagsJustAddedDays, 7, 'the import is undone');
});

test('import: an edit saved while the settings are read for the preview stays on the page', async t => {
  const h = setup(t);
  const gate = deferred();
  h.click(h.$('#jeTaImport'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-admin', settings: { StatusTagsJustAddedDays: 9 } }));
  h.flags.configGate = gate.promise;
  h.click(h.action('next'));
  await h.settle();
  assert.equal(h.flags.configReads, 1);
  h.ctx.set('TagLayout', 'bands');
  assert.equal(await h.ctx.flush(), true);
  gate.resolve();
  await h.settle();
  assert.ok(h.action('apply'), 'the preview is shown');
  assert.equal(h.ctx.config.TagLayout, 'bands');
});

test('offered presets: Undo of a removal puts that preset back into the list as it is by then', async t => {
  const preset = (id) => ({ v: 1, kind: 'je-media-tags-preset', id, name: id.toUpperCase(), description: '', settings: { TagGap: 'tight' } });
  const h = setup(t, { config: { TagOfferedPresets: JSON.stringify([preset('a'), preset('b')]) } });
  h.click(h.$('[data-offer-id="a"] [data-offer-action="remove"]'));
  await h.settle();
  // Another administrator offered C meanwhile, and this one takes theirs.
  h.server.TagOfferedPresets = JSON.stringify([preset('b'), preset('c')]);
  await h.ctx.flush();
  h.click(h.$('#jeTaSaved [data-je-theirs]'));
  await h.settle();
  assert.deepEqual([...h.root.querySelectorAll('[data-offer-id]')].map((el) => el.dataset.offerId), ['b', 'c']);
  h.click(h.$('.je-ta-snack button'));
  await h.ctx.flush();
  assert.deepEqual(JSON.parse(h.server.TagOfferedPresets).map((p) => p.id), ['a', 'b', 'c']);
});

test('offered presets: Undo of a removal adds no twenty-first preset, which the server would refuse', async t => {
  const preset = (id) => ({ v: 1, kind: 'je-media-tags-preset', id, name: id, description: '', settings: { TagGap: 'tight' } });
  const others = Array.from({ length: 19 }, (_, i) => preset(`p${i}`));
  const h = setup(t, { config: { TagOfferedPresets: JSON.stringify([preset('a'), ...others]) } });
  h.click(h.$('[data-offer-id="a"] [data-offer-action="remove"]'));
  await h.settle();
  await h.ctx.flush();
  h.ctx.set('TagOfferedPresets', JSON.stringify([...others, preset('b')]));
  await h.ctx.flush();
  const saves = h.patches.length;
  h.click(h.$('.je-ta-snack button'));
  await h.ctx.flush();
  assert.equal(h.patches.length, saves, 'nothing is sent');
  assert.match(h.$('.je-ta-snack').textContent, /20 presets are offered already\. Remove one first\./);
});

test('Age rating row updates its hidden rating count when public settings arrive after an import or Undo, without redrawing the tab or asking the server', async t => {
  const live = liveFixture();
  const h = setup(t, {
    sections: [...SECTIONS, 'group-age-rating', 'colours'],
    config: { TagHiddenValues: { AgeRating: ['g'] } },
    pluginConfig: { TagHiddenValues: { AgeRating: ['g'] }, TagHiddenAgeRatings: ['G', 'TV-Y', 'TV-G'] },
    live: live.live,
  });
  await h.settle();
  const row = h.$('.je-ta-grow[data-group="ageRating"]');
  const sum = row.querySelector('.je-ta-grow-sum');
  assert.equal(sum.textContent, 'Colour-coded by board · 3 ratings hidden');

  // Import settings that hide another age rating board; public settings have not arrived yet.
  h.click(h.$('#jeTaImport'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-admin', settings: { TagHiddenValues: { AgeRating: ['pg13'] } } }));
  h.click(h.action('next'));
  await h.settle();
  h.click(h.action('apply'));
  await h.settle();
  await h.settle();
  assert.deepEqual(plain(h.server.TagHiddenValues), { AgeRating: ['pg13'] });
  assert.equal(sum.textContent, 'Colour-coded by board · 3 ratings hidden', 'before public settings arrive, the old count is still shown');

  // Open Groups, expand the Age rating row, and focus a control inside it.
  h.click(h.$('#jeTaTab-groups'));
  h.click(row.querySelector('.je-ta-expand'));
  assert.equal(row.dataset.open, 'true');
  const scopeBox = h.$('#jeTaScope-ageRating-movies');
  scopeBox.focus();
  assert.equal(h.document.activeElement, scopeBox);

  const presetsSection = h.A.sections.find((s) => s.id === 'server-presets');
  let tabRedraws = 0;
  const realRefresh = presetsSection.refresh;
  presetsSection.refresh = (...args) => { tabRedraws++; return realRefresh(...args); };
  h.cleanup.push(() => { presetsSection.refresh = realRefresh; });
  const requestsBefore = h.requests.length;
  const readsBefore = h.flags.configReads;

  h.JE.pluginConfig.TagHiddenValues = { AgeRating: ['pg13'] };
  h.JE.pluginConfig.TagHiddenAgeRatings = ['PG-13', '12A', '12', 'FSK 12', 'M'];
  live.change({ config: ['TagHiddenValues', 'TagHiddenAgeRatings'] });

  assert.equal(sum.textContent, 'Colour-coded by board · 5 ratings hidden', 'updates to the new count once public settings arrive');
  assert.equal(h.$('.je-ta-grow[data-group="ageRating"]'), row, 'same row node');
  assert.equal(row.dataset.open, 'true', 'open group row stays open');
  assert.equal(h.document.activeElement, scopeBox, 'focus stays on the control');
  assert.equal(h.root.dataset.tab, 'groups');
  assert.equal(tabRedraws, 0, 'the tab is not redrawn');
  assert.equal(h.requests.length, requestsBefore, 'no extra server request');
  assert.equal(h.flags.configReads, readsBefore, 'configuration is not read again');

  // Undo the import, open a window (Export dialog), then deliver the restored public settings.
  h.click(h.$('.je-ta-snack button'));
  await h.ctx.flush();
  await h.settle();
  await h.settle();
  assert.deepEqual(plain(h.server.TagHiddenValues), { AgeRating: ['g'] });
  assert.equal(sum.textContent, 'Colour-coded by board · 5 ratings hidden', 'before public settings arrive after Undo, the previous count is still shown');

  h.click(h.$('#jeTaTab-server'));
  h.click(h.$('#jeTaExport'));
  await h.settle();
  const openDialog = h.dialog();
  assert.ok(openDialog, 'Export window is open');
  const redrawsBeforeUndo = tabRedraws;
  const requestsBeforeUndo = h.requests.length;
  const readsBeforeUndo = h.flags.configReads;

  h.JE.pluginConfig.TagHiddenValues = { AgeRating: ['g'] };
  h.JE.pluginConfig.TagHiddenAgeRatings = ['G', 'TV-Y', 'TV-G'];
  live.change({ config: ['TagHiddenValues', 'TagHiddenAgeRatings'] });

  assert.equal(sum.textContent, 'Colour-coded by board · 3 ratings hidden', 'updates after Undo once public settings arrive');
  assert.equal(h.dialog(), openDialog, 'open window stays open');
  assert.equal(h.root.dataset.tab, 'server');
  assert.equal(tabRedraws, redrawsBeforeUndo, 'the tab is not redrawn on Undo either');
  assert.equal(h.requests.length, requestsBeforeUndo);
  assert.equal(h.flags.configReads, readsBeforeUndo);

  // After the view is disposed, later public settings changes do nothing.
  h.ctx.dispose();
  h.JE.pluginConfig.TagHiddenAgeRatings = ['R'];
  live.change({ config: ['TagHiddenAgeRatings'] });
  assert.equal(sum.textContent, 'Colour-coded by board · 3 ratings hidden');
});

test('Age rating row keeps an unsaved hidden-board edit when older public settings arrive, then follows the new count after the save', async t => {
  const live = liveFixture();
  const ageCatalog = {
    ...catalog,
    age: [
      { id: 'g', ratings: ['G', 'TV-Y', 'TV-G'] },
      { id: 'pg13', ratings: ['PG-13', '12A', '12', 'FSK 12', 'M'] },
    ],
    groups: { ...catalog.groups, ageRating: [{ key: 'g', name: 'G' }, { key: 'pg13', name: 'PG-13' }] },
  };
  const h = setup(t, {
    sections: [...SECTIONS, 'group-age-rating', 'colours'],
    config: { TagHiddenValues: { AgeRating: ['g'] } },
    pluginConfig: { TagHiddenValues: { AgeRating: ['g'] }, TagHiddenAgeRatings: ['G', 'TV-Y', 'TV-G'] },
    live: live.live,
    catalog: ageCatalog,
  });
  await h.settle();
  await h.settle();
  const sum = h.$('.je-ta-grow[data-group="ageRating"] .je-ta-grow-sum');
  assert.equal(sum.textContent, 'Colour-coded by board · 3 ratings hidden');

  // Hide another age rating board in Look and feel (queued for save, not saved yet).
  h.click(h.$('#jeTaTab-colours'));
  h.click(h.$('#tagStyleTabs .je-ts-tab[data-group="ageRating"]'));
  h.click(h.$('#tagStyleTargetToggle'));
  h.click(h.$('#tagStyleTargets .je-ts-target[data-label="pg13"]'));
  h.click(h.$('#tagStyleHide'));
  assert.equal(sum.textContent, 'Colour-coded by board · 8 ratings hidden');

  // Older public settings arrive while the edit is still waiting to save.
  h.JE.pluginConfig.TagHiddenValues = { AgeRating: ['g'] };
  h.JE.pluginConfig.TagHiddenAgeRatings = ['G', 'TV-Y', 'TV-G'];
  live.change({ config: ['TagHiddenValues', 'TagHiddenAgeRatings'] });
  assert.equal(sum.textContent, 'Colour-coded by board · 8 ratings hidden', 'waiting save is not overwritten by older public settings');

  // A failed save keeps the edit protected against older public settings too.
  h.expectConsoleError(/could not save the Media Tags settings/);
  h.flags.failSave = true;
  assert.equal(await h.ctx.flush(), false);
  h.JE.pluginConfig.TagHiddenValues = null;
  h.JE.pluginConfig.TagHiddenAgeRatings = [];
  live.change({ config: ['TagHiddenValues', 'TagHiddenAgeRatings'] });
  assert.equal(sum.textContent, 'Colour-coded by board · 8 ratings hidden', 'failed save stays protected');

  // Once the save goes through, the new public settings update the count.
  h.flags.failSave = false;
  assert.equal(await h.ctx.flush(), true);
  assert.deepEqual(plain(h.server.TagHiddenValues), { AgeRating: ['g', 'pg13'] });
  h.JE.pluginConfig.TagHiddenValues = { AgeRating: ['g', 'pg13'] };
  h.JE.pluginConfig.TagHiddenAgeRatings = ['G', 'TV-Y', 'TV-G', 'PG-13', '12A', '12', 'FSK 12', 'M', '12+'];
  live.change({ config: ['TagHiddenValues', 'TagHiddenAgeRatings'] });
  assert.equal(sum.textContent, 'Colour-coded by board · 9 ratings hidden', 'after the save, new public settings update the count');
});

test('Age rating row does not draw onto a detached page after it leaves the document without dispose', async t => {
  const live = liveFixture();
  const h = setup(t, {
    sections: [...SECTIONS, 'group-age-rating', 'colours'],
    config: { TagHiddenValues: { AgeRating: ['g'] } },
    pluginConfig: { TagHiddenValues: { AgeRating: ['g'] }, TagHiddenAgeRatings: ['G', 'TV-Y', 'TV-G'] },
    live: live.live,
  });
  await h.settle();
  const sum = h.$('.je-ta-grow[data-group="ageRating"] .je-ta-grow-sum');
  assert.equal(sum.textContent, 'Colour-coded by board · 3 ratings hidden');

  // Jellyfin evicts the page element on viewdestroy without disposing the view.
  h.root.remove();
  assert.equal(h.root.isConnected, false);
  assert.equal(h.ctx.disposed, false);

  h.JE.pluginConfig.TagHiddenValues = { AgeRating: ['pg13'] };
  h.JE.pluginConfig.TagHiddenAgeRatings = ['PG-13', '12A', '12', 'FSK 12', 'M'];
  live.change({ config: ['TagHiddenValues', 'TagHiddenAgeRatings'] });
  assert.equal(sum.textContent, 'Colour-coded by board · 3 ratings hidden', 'detached page is left untouched');
});

test('Age rating row updates to the new public count once an in-flight TagHiddenValues save finishes', async t => {
  const live = liveFixture();
  const ageCatalog = {
    ...catalog,
    age: [
      { id: 'g', ratings: ['G', 'TV-Y', 'TV-G'] },
      { id: 'pg13', ratings: ['PG-13', '12A', '12', 'FSK 12', 'M'] },
    ],
    groups: { ...catalog.groups, ageRating: [{ key: 'g', name: 'G' }, { key: 'pg13', name: 'PG-13' }] },
  };
  const h = setup(t, {
    sections: [...SECTIONS, 'group-age-rating', 'colours'],
    config: { TagHiddenValues: { AgeRating: ['g'] } },
    pluginConfig: { TagHiddenValues: { AgeRating: ['g'] }, TagHiddenAgeRatings: ['G', 'TV-Y', 'TV-G'] },
    live: live.live,
    catalog: ageCatalog,
  });
  await h.settle();
  await h.settle();
  const sum = h.$('.je-ta-grow[data-group="ageRating"] .je-ta-grow-sum');
  assert.equal(sum.textContent, 'Colour-coded by board · 3 ratings hidden');

  // Hide another age rating board and hold its save in flight.
  h.click(h.$('#jeTaTab-colours'));
  h.click(h.$('#tagStyleTabs .je-ts-tab[data-group="ageRating"]'));
  h.click(h.$('#tagStyleTargetToggle'));
  h.click(h.$('#tagStyleTargets .je-ts-target[data-label="pg13"]'));
  h.click(h.$('#tagStyleHide'));
  assert.equal(sum.textContent, 'Colour-coded by board · 8 ratings hidden');

  const gate = deferred();
  h.flags.saveGate = gate.promise;
  const saving = h.ctx.flush();
  await h.settle();
  assert.equal(h.patches.length, 1);
  assert.equal(h.A.pendingState().state, 'saving');

  // Public settings with the server's new count arrive before host.patch resolves.
  const presetsSection = h.A.sections.find((s) => s.id === 'server-presets');
  let tabRedraws = 0;
  const realRefresh = presetsSection.refresh;
  presetsSection.refresh = (...args) => { tabRedraws++; return realRefresh(...args); };
  h.cleanup.push(() => { presetsSection.refresh = realRefresh; });
  const requestsBefore = h.requests.length;
  const readsBefore = h.flags.configReads;

  h.JE.pluginConfig.TagHiddenValues = { AgeRating: ['g', 'pg13'] };
  h.JE.pluginConfig.TagHiddenAgeRatings = ['G', 'TV-Y', 'TV-G', 'PG-13', '12A', '12', 'FSK 12', 'M', '12+'];
  live.change({ config: ['TagHiddenValues', 'TagHiddenAgeRatings'] });
  assert.equal(sum.textContent, 'Colour-coded by board · 8 ratings hidden', 'kept while the save is still in flight');

  // Once the save ends, the row picks up the public count without redrawing the tab or asking the server again.
  h.flags.saveGate = null;
  gate.resolve();
  assert.equal(await saving, true);
  assert.equal(sum.textContent, 'Colour-coded by board · 9 ratings hidden', 'shows the new public count once the save ends');
  assert.equal(tabRedraws, 0, 'the tab is not redrawn');
  assert.equal(h.requests.length, requestsBefore, 'no extra server request');
  assert.equal(h.flags.configReads, readsBefore, 'configuration is not read again');
});

test('Import: another order of the quality tags shows at once, and moving another row keeps it', async t => {
  const h = setup(t, { sections: ['server-portable', 'group-quality'] });
  const rows = () => Array.from(h.root.querySelectorAll('li[data-ordered]'));
  const order = () => rows().map((li) => li.dataset.ordered);
  const [first, second, ...rest] = order();
  h.click(h.$('#jeTaImport'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-admin', settings: { ResolutionTagOrder: 2, SourceTagOrder: 1 } }));
  h.click(h.action('next'));
  await h.settle();
  h.click(h.action('apply'));
  await h.settle();
  assert.deepEqual([h.server.ResolutionTagOrder, h.server.SourceTagOrder], [2, 1], 'the import itself');
  assert.deepEqual(order(), [second, first, ...rest]);
  assert.deepEqual(rows().slice(0, 2).map((li) => [li.querySelector('.je-ta-rank').textContent, li.querySelector('[data-move="-1"]').disabled]), [['1', true], ['2', false]]);
  h.click(h.root.querySelector(`li[data-ordered="${rest[3]}"] [data-move="-1"]`));
  await h.ctx.flush();
  await h.settle();
  assert.deepEqual([h.server.ResolutionTagOrder, h.server.SourceTagOrder], [2, 1], 'moving another row keeps the imported order');
  // Another administrator's order, read while a row has the keyboard: it stays on that row.
  const held = h.root.querySelector(`li[data-ordered="${first}"] input`);
  held.focus();
  h.ctx.reload({ ...structuredClone(h.server), ResolutionTagOrder: 1, SourceTagOrder: 2 });
  assert.deepEqual(order().slice(0, 2), [first, second]);
  assert.equal(h.document.activeElement, held);
});
