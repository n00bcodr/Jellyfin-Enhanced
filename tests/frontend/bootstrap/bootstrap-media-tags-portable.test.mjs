import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApiClient, createHarness } from '../helpers/harness.mjs';
import { sharedWindow } from '../helpers/shared-window.mjs';
import { liveFixture } from '../helpers/live.mjs';
import { advance } from '../helpers/runtime/clock.mjs';
import { pressEnter } from '../helpers/window-keys.mjs';

// Media Tags import, export and presets in the settings panel hub
// (settingspanel/ui-panel-tag-portable.js): the real panel host, hub and
// settings save path over a mocked server that answers the portable
// endpoints the way Shared/MediaTags/MediaTagsPortable.cs does.

const otherToggles = ['autoPauseToggle', 'autoResumeToggle', 'autoPipToggle', 'autoSkipIntroToggle', 'autoSkipOutroToggle', 'autoSkipRecapToggle', 'autoSkipPreviewToggle', 'autoSkipCommercialToggle',
  'randomButtonToggle', 'randomUnwatchedOnly', 'randomScopeCurrentContainer', 'showWatchProgressToggle', 'showFileSizesToggle', 'showItemBitrateToggle', 'showAudioLanguagesToggle',
  'removeContinueWatchingToggle', 'pauseScreenToggle', 'disableCustomSubtitleStyles', 'longPress2xEnabled', 'pipButtonEnabled', 'jumpBackButtonEnabled', 'subtitleSyncButtonEnabled', 'randomIncludeMovies', 'randomIncludeShows'];

/** plugin.js's key converters (object keys, arrays as they are). */
const convert = (first) => function walk(obj) {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return obj;
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [first(k.charAt(0)) + k.slice(1), walk(v)]));
};

const CINEPHILE = { v: 1, kind: 'je-media-tags-preset', id: 'cinephile', name: 'Cinephile', description: 'English text', settings: { TagLayout: 'corners', AwardsTagsEnabled: true } };

const settle = async (n = 4) => { for (let i = 0; i < n; i++) await new Promise(resolve => setTimeout(resolve, 0)); };
const page = otherToggles.map(id => `<input type="checkbox" id="${id}">`).join('') + '<input id="pauseScreenDelayInput"><button id="releaseNotesBtn"></button>';

/** JE as each test finds it (what the modules published stays). */
const bridge = (settings = {}, plugin = {}) => ({
  pluginConfig: { HelpPanelAutocloseDelay: 60000, ...plugin },
  userConfig: { settings: convert(c => c.toLowerCase())(settings), shortcuts: { Shortcuts: [] }, settingsRevision: 'fixture-loaded' },
  currentSettings: {},
  t: (key, params) => (params ? `${key}:${Object.values(params).join('|')}` : key),
  toast() {}, keyListener() {}, initializeShortcuts() {}, state: { activeShortcuts: {} }, pauseScreenInstance: {},
  themer: { getThemeVariables: () => ({ panelBg: '#000', secondaryBg: '#111', primaryAccent: '#0af', altAccent: '#222', blur: '0px', textColor: '#fff', logo: '' }) },
});

/** The panel host with the real hub, settings save path and session, signed in as nobody yet. */
function openPage() {
  const h = createHarness({ html: page, JE: bridge(), globals: { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) } });
  h.window.Element.prototype.getClientRects = function () { return [{ width: 1, height: 1 }]; };
  h.window.Element.prototype.scrollIntoView = function () {};
  h.window.URL.createObjectURL = () => 'blob:je-test';
  h.window.URL.revokeObjectURL = () => {};
  h.JE.toCamelCase = convert(c => c.toLowerCase());
  h.JE.toPascalCase = convert(c => c.toUpperCase());
  for (const file of ['core/ui-kit.js', 'core/media-language.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'core/tag-look.js', 'tags/tag-layout-styles.js', 'tags/rating-sources.js', 'enhanced/config.js', 'enhanced/icons.js', 'enhanced/helpers.js']) h.load(file);
  h.JE.currentSettings = h.JE.loadSettings();
  h.JE.core.navigation = { onNavigate: () => () => {} };
  h.window.ApiClient = signedOut;
  h.load('core/session.js');
  h.JE.escapeHtml = h.JE.core.ui.escapeHtml;
  for (const file of ['ui-panel-settings.js', 'ui-panel-tag-editor.js', 'ui-panel-tag-looks.js', 'ui-panel-tag-preview.js', 'ui-panel-tag-portable.js', 'ui-panel-media-tags.js']) h.load(`enhanced/settingspanel/${file}`);
  const ui = h.JE.internals.enhancedUi;
  ui.buildPanelHtml = ctx => '<div class="panel-header"><div id="jePanelTitle">JE</div><button id="closeSettingsPanel">x</button></div>'
    + '<div class="je-panel-dock"><select id="jePanelSection"></select></div><div class="je-panel-body"><nav class="je-panel-nav"><input id="jePanelSearch" type="search"><ul id="jePanelSearchResults" hidden></ul><div class="je-panel-nav-items"></div></nav>'
    + `<div class="je-panel-main"><button id="jePanelBack"></button>${ui.buildMediaTagsHubHtml(ctx)}</div></div>`;
  for (const name of ['wireShortcutEditor', 'wireHiddenContentListeners', 'wireLanguageControls']) ui[name] = () => {};
  h.load('enhanced/settingspanel/ui-panel.js');
  return h;
}

/**
 * The modules are loaded once for the file. Between two tests the panel closes and the user signs out, which ends all
 * that the modules keep for a session (the Undo offer, the queued saves); the page, JE's state and the server are each
 * test's own.
 */
const signedOut = createApiClient({ getCurrentUserId: () => null, serverId: () => null });
const shared = sharedWindow({
  open: openPage,
  async leave(h) {
    h.document.getElementById('closeSettingsPanel')?.click();
    h.window.ApiClient = signedOut;
    h.JE.session.checkNow('next-test');
    await settle();
  },
});

/**
 * The panel with the hub, over a server that stores settings.json (PascalCase)
 * and answers the media-tags endpoints.
 * @param {import('node:test').TestContext} t
 * Each user (and server) has its own store; `flags` hold or fail requests:
 * saveGate holds settings.json POSTs until it resolves, failSave answers them
 * with a 500, exportGate answers the export with what it resolves to.
 * @param {{stored?: object, plugin?: object, mine?: object[], offered?: object[], preview?: (doc: object) => object, refuse?: () => object}} [options]
 * `refuse` gives the failed answer to every document sent.
 */
function setup(t, { stored = {}, plugin = {}, mine = [], offered = [], preview, refuse } = {}) {
  const requests = [];
  const server = {
    settings: { TagLayoutSettingsVersion: 1, QualityTagsEnabled: true, RatingTagsEnabled: true, StatusTagsEnabled: true, TagLayout: 'corners', ...stored },
    mine: structuredClone(mine),
  };
  /** @type {{saveGate: Promise<void>|null, failSave: boolean, exportGate: Promise<object>|null}} */
  const flags = { saveGate: null, failSave: false, exportGate: null };
  const identity = { user: 'user-a', server: 'server-a' };
  const accounts = new Map([['server-a/user-a', server]]);
  /** The store a request is for (by the user id in its path and the current server). */
  const accountOf = (path) => accounts.get(`${identity.server}/${path.split('/user-settings/')[1]?.split('/')[0]}`) || server;
  /** What the server's preview answers: each posted field changes from the stored value; Foo is unknown. */
  const defaultPreview = (doc) => {
    const changes = [];
    const skipped = [];
    const imported = {};
    for (const [field, to] of Object.entries(doc.settings || {})) {
      if (field === 'Foo') { skipped.push({ field, reason: 'unknown', detail: null }); continue; }
      imported[field] = to;
      const from = server.settings[field] ?? null;
      if (JSON.stringify(from) !== JSON.stringify(to)) changes.push({ field, from, to });
    }
    return { kind: doc.kind, v: 1, name: doc.name ?? null, description: doc.description ?? null, imported, changes, skipped };
  };
  const copies = [];
  const clicks = [];
  const h = shared(t);
  h.document.body.innerHTML = page;
  Object.assign(h.JE, bridge(server.settings, plugin));
  h.window.ApiClient = createApiClient({
    getCurrentUserId: () => identity.user,
    serverId: () => identity.server,
    getUrl: (path) => `http://jellyfin.test/${path.replace(/^\//, '')}`,
    ajax: async (request) => {
      const url = new URL(request.url);
      const path = url.pathname;
      const wire = request.data ? JSON.parse(request.data) : null;
      // A GET carries no body (wire is null).
      const body = path.endsWith('/settings-document') ? wire?.Settings : wire;
      requests.push({ type: request.type, path, body, server: identity.server });
      const account = accountOf(path);
      if (refuse && request.type === 'POST' && /\/media-tags\/(preview|presets)$/.test(path)) throw refuse();
      if (path.endsWith('/settings-document')) {
        if (request.type === 'POST') {
          if (flags.saveGate) await flags.saveGate;
          if (flags.failSave) throw { status: 500 };
          account.settings = body;
          return { Revision: 'fixture-saved' };
        }
        return structuredClone(account.settings);
      }
      if (path.endsWith('/media-tags/export')) {
        if (flags.exportGate) return await flags.exportGate;
        return { v: 1, kind: 'je-media-tags-user', settings: { TagLayout: account.settings.TagLayout, QualityTagsEnabled: account.settings.QualityTagsEnabled } };
      }
      if (path.endsWith('/media-tags/preview')) {
        const answer = (preview || defaultPreview)(body);
        if (answer.error) throw { status: 400, json: async () => answer };
        return answer;
      }
      if (path.endsWith('/media-tags/presets') && request.type === 'GET') return { max: 10, builtIn: [CINEPHILE], offered, mine: structuredClone(account.mine) };
      if (path.endsWith('/media-tags/presets') && request.type === 'POST') {
        if (account.mine.length >= 10) throw { status: 400, json: async () => ({ error: 'full', max: 10 }) };
        const preset = { v: 1, kind: 'je-media-tags-preset', id: `p${account.mine.length + 1}`, name: body.name.trim(), description: body.description || '', settings: body.settings };
        account.mine.push(preset);
        return { preset, skipped: body.settings.Foo !== undefined ? [{ field: 'Foo', reason: 'unknown', detail: null }] : [] };
      }
      if (request.type === 'DELETE' && path.includes('/media-tags/presets/')) {
        account.mine = account.mine.filter(p => p.id !== decodeURIComponent(path.split('/').pop()));
        return { Revision: 'fixture-saved' };
      }
      if (path.endsWith('/tag-styles')) return {};
      if (path.endsWith('/Localization/Cultures')) return [{ TwoLetterISOLanguageName: 'fr', DisplayName: 'French' }];
      return null;
    },
  });
  Object.defineProperty(h.window.navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { copies.push(text); } } });
  h.window.HTMLAnchorElement.prototype.click = function () { clicks.push(this.download); };
  h.JE.session.checkNow('test-start');
  h.JE.currentSettings = h.JE.loadSettings();
  const $ = selector => h.document.querySelector(selector);
  const click = (el) => { assert.ok(el, 'control exists'); el.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true })); };
  const dialog = () => $('.je-pt-dialog');
  const action = (name) => dialog()?.querySelector(`[data-pt-action="${name}"]`);
  const paste = (text) => {
    const area = dialog().querySelector('[data-pt-paste]');
    area.value = text;
    area.dispatchEvent(new h.window.Event('input', { bubbles: true }));
  };
  return {
    ...h, server, accounts, flags, requests, copies, clicks, settle, $, click, dialog, action, paste,
    /**
     * Sign in as another user (or the same user on another server) in this tab, as
     * plugin.js does: the session resets, then the new user's settings load. The
     * open panel stays on screen unless `closePanel`.
     * @param {string} user @param {object} [settings] - Their stored settings (a new account).
     * @param {{server?: string, closePanel?: boolean}} [opts]
     */
    switchUser(user, settings, { server: serverName = identity.server, closePanel = false } = {}) {
      const key = `${serverName}/${user}`;
      if (settings) accounts.set(key, { settings: structuredClone(settings), mine: [] });
      identity.user = user;
      identity.server = serverName;
      h.JE.session.checkNow('test-switch');
      // The loader keeps the loaded document's revision (bootstrap/loader/user-config.ts); the panel needs it to open.
      h.JE.userConfig = { settings: convert(c => c.toLowerCase())(accounts.get(key).settings), shortcuts: { Shortcuts: [] }, settingsRevision: 'fixture-loaded' };
      h.JE.currentSettings = h.JE.loadSettings();
      if (closePanel) $('#closeSettingsPanel')?.click();
    },
    account: (user, serverName = 'server-a') => accounts.get(`${serverName}/${user}`),
    async open() { await h.JE.showEnhancedPanel(); await settle(); },
    key(el, key) { el.dispatchEvent(new h.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); },
    status: () => dialog()?.querySelector('.je-pt-status').textContent,
    names: (source) => Array.from(h.document.querySelectorAll(`[data-tp-source="${source}"] .je-mth-tp-name`), el => el.textContent),
  };
}

test('the Layout tab lists built-in, offered and own presets and the import and export actions', async t => {
  const h = setup(t, { mine: [{ id: 'p1', name: 'Mine', description: 'Saved here', settings: { TagGap: 'tight' } }], offered: [{ id: 'family', name: 'Family', description: '', settings: { TagScale: 'larger' } }] });
  await h.open();
  const layout = h.$('#jeMthPanel-layout');
  assert.ok(layout.querySelector('#jeMthPresets') && layout.querySelector('#jeMthPortable'), 'both cards are on the Layout tab');
  // Built-ins are translated by id; offered and own presets show their own names.
  assert.deepEqual(h.names('builtIn'), ['tag_presets_builtin_cinephile']);
  assert.deepEqual(h.names('offered'), ['Family']);
  assert.deepEqual(h.names('mine'), ['Mine']);
  assert.match(h.$('[data-tp-source="mine"] .je-mth-tp-count').textContent, /tag_looks_condition_count:1\|10/);
  assert.equal(h.$('[data-tp-source="builtIn"] [data-tp="delete"]'), null, 'only your own presets can be deleted');
  assert.ok(h.$('[data-tp-source="mine"] [data-tp="delete"]'));
  assert.equal(h.$('[data-tp-source="builtIn"] [data-tp="apply"]').getAttribute('aria-label'), 'tag_presets_apply_named:tag_presets_builtin_cinephile');
  // The settings search finds the new controls too.
  const labels = h.JE.internals.enhancedUi.mediaTagsHub.searchIndex().map(e => e.label);
  for (const label of ['tag_portable_export', 'tag_portable_import', 'tag_presets_save', 'tag_presets_import']) assert.ok(labels.includes(label), label);
});

test('a preset saved on another device is in the list of a panel that is shown again', async t => {
  const h = setup(t);
  h.JE.live = liveFixture().live;
  t.after(() => { delete h.JE.live; });
  await h.open();
  const panel = h.$('#jellyfin-enhanced-panel'), asked = () => h.requests.filter(r => r.path.endsWith('/media-tags/presets')).length;
  assert.deepEqual([h.names('mine'), asked()], [[], 1]);
  h.click(h.$('#closeSettingsPanel'));
  h.server.mine.push({ id: 'p9', name: 'From the phone', description: '', settings: { TagGap: 'tight' } });
  await h.open();
  assert.equal(h.$('#jellyfin-enhanced-panel'), panel, 'the same panel');
  assert.deepEqual([h.names('mine'), asked()], [['From the phone'], 2]);
});

test('export shows the server document, downloads it and copies it; Escape closes only the dialog', async t => {
  const h = setup(t);
  await h.open();
  const button = h.$('[data-tp="export"]');
  button.focus();
  h.click(button);
  await h.settle();
  const dialog = h.dialog();
  assert.equal(dialog.getAttribute('role'), 'dialog');
  assert.equal(dialog.getAttribute('aria-modal'), 'true');
  assert.ok(h.$('#jellyfin-enhanced-panel').contains(dialog), 'drawn inside the panel');
  const text = dialog.querySelector('textarea').value;
  assert.deepEqual(JSON.parse(text), { v: 1, kind: 'je-media-tags-user', settings: { TagLayout: 'corners', QualityTagsEnabled: true } });
  assert.ok(h.requests.some(r => r.path.endsWith('/media-tags/export')));
  h.click(h.action('download'));
  assert.match(h.clicks[0], /^jellyfin-media-tags-\d{4}-\d{2}-\d{2}\.json$/);
  h.click(h.action('copy'));
  await h.settle();
  assert.equal(h.copies[0], text);
  assert.equal(h.status(), 'tag_portable_copied');
  h.key(dialog, 'Escape');
  assert.equal(h.dialog(), null, 'the dialog closed');
  assert.ok(h.$('#jellyfin-enhanced-panel'), 'the panel stayed open');
  assert.equal(h.document.activeElement, button, 'focus went back to Export');
});

for (const [name, key] of [['the key of an LG remote', { key: 'GoBack', keyCode: 461 }], ['the key of a Samsung remote', { key: 'Unidentified', keyCode: 10009 }], ['a step in the history', null]]) test(`on a TV Back (${name}) closes the export window and nothing behind it`, async t => {
  const h = setup(t), button = () => h.$('[data-tp="export"]');
  h.document.documentElement.classList.add('layout-tv');
  await h.open();
  button().focus();
  h.click(button());
  await h.settle();
  assert.ok(h.dialog().contains(h.document.activeElement));
  const press = repeat => { const event = new h.window.KeyboardEvent('keydown', { ...key, repeat, bubbles: true, cancelable: true }); h.document.activeElement.dispatchEvent(event); return event.defaultPrevented; };
  if (key) assert.deepEqual([press(false), press(true)], [true, true], 'Jellyfin hears neither the key nor its repeats');
  else h.window.history.back();
  await advance(600);
  assert.deepEqual([h.dialog(), !!h.$('#jellyfin-enhanced-panel'), h.document.activeElement], [null, true, button()]);
});

for (const [name, key] of [['a key', { key: 'Escape' }], ['a step in the history', null]]) test(`on a TV Back (${name}) closes each window of the tag settings and nothing behind it, also when the focus is beside the window`, async t => {
  const h = setup(t, { mine: [{ id: 'p1', name: 'Mine', description: '', settings: { TagGap: 'tight' } }] });
  h.document.documentElement.classList.add('layout-tv');
  h.window.navigator.clipboard.writeText = async () => { throw new Error('No clipboard here'); }; // Then sharing shows the text.
  await h.open();
  for (const window of ['export', 'import', 'save-preset', 'import-preset', 'apply', 'share']) {
    h.click(h.$(`${['apply', 'share'].includes(window) ? '[data-tp-source="mine"] ' : ''}[data-tp="${window}"]`));
    await h.settle();
    assert.ok(h.dialog(), window);
    h.$('#jellyfin-enhanced-panel').focus(); // A press beside it; or its button was disabled while the server was asked.
    assert.ok(!h.dialog().contains(h.document.activeElement));
    if (key) h.document.activeElement.dispatchEvent(new h.window.KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true }));
    else h.window.history.back();
    await advance(600);
    assert.deepEqual([window, h.dialog(), !!h.$('#jellyfin-enhanced-panel')], [window, null, true]);
  }
});

test('on a TV the arrows stay inside the windows of the tag settings: for sharing, for bringing in, and what a preset changes', async t => {
  const h = setup(t, { mine: [{ id: 'p1', name: 'Mine', description: '', settings: { TagGap: 'tight' } }] });
  await h.open();
  for (const name of ['export', 'import', 'save-preset', 'import-preset', 'apply']) {
    h.click(h.$(`${name === 'apply' ? '[data-tp-source="mine"] ' : ''}[data-tp="${name}"]`));
    await h.settle();
    // Jellyfin looks for the next control in there, by its place on the screen (focusManager.js).
    assert.equal(h.document.activeElement.closest('.focuscontainer'), h.dialog() ?? 'a window', name);
    h.click(h.dialog().querySelector('[data-pt-close]'));
  }
});

test('Enter held too long on Apply of a preset shows what would change and does not apply it, and on Close does not show it again', async t => {
  const h = setup(t, { mine: [{ id: 'p1', name: 'Mine', description: '', settings: { TagGap: 'tight' } }] });
  await h.open();
  const button = h.$('[data-tp-source="mine"] [data-tp="apply"]');
  button.focus();
  pressEnter(h);
  await h.settle();
  assert.equal(h.document.activeElement, h.action('apply'), 'the changes are shown, with the focus on their Apply');
  pressEnter(h, true);
  await h.settle();
  assert.ok(h.dialog(), 'the dialog waits for an answer');
  h.dialog().querySelector('[data-pt-close]').focus();
  pressEnter(h);
  assert.deepEqual([h.dialog(), h.document.activeElement], [null, button]);
  pressEnter(h, true);
  await h.settle();
  assert.equal(h.dialog(), null, 'the dialog stays closed');
  assert.notEqual(h.server.settings.TagGap, 'tight');
});

test('Enter held too long on Undo does not open the import window', async t => {
  const h = setup(t, { mine: [{ id: 'p1', name: 'Mine', description: '', settings: { TagGap: 'tight' } }] });
  await h.open();
  h.click(h.$('[data-tp-source="mine"] [data-tp="apply"]'));
  await h.settle();
  h.click(h.action('apply'));
  await h.settle();
  const undo = h.$('[data-tp-undo] [data-tp="undo"]');
  undo.focus();
  pressEnter(h);
  await h.settle();
  assert.equal(h.document.activeElement, h.$('[data-tp="import"]'));
  pressEnter(h, true);
  await h.settle();
  assert.equal(h.dialog(), null);
});

test('Enter held too long on Preview does not import what it shows', async t => {
  const h = setup(t);
  await h.open();
  h.click(h.$('[data-tp="import"]'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-user', settings: { TagGap: 'tight' } }));
  h.action('next').focus();
  pressEnter(h);
  await h.settle();
  assert.equal(h.document.activeElement, h.action('apply'));
  pressEnter(h, true);
  await h.settle();
  assert.ok(h.dialog(), 'the dialog waits for an answer');
  assert.notEqual(h.server.settings.TagGap, 'tight');
});

test('import checks the document on the server, shows changes and skipped fields, applies after a confirmation and undoes', async t => {
  const h = setup(t);
  await h.open();
  h.click(h.$('[data-tp="import"]'));
  await h.settle();
  // Not JSON: refused here, nothing sent.
  h.paste('{nope');
  h.click(h.action('next'));
  assert.equal(h.status(), 'tag_portable_error_not_json');
  assert.ok(!h.requests.some(r => r.path.endsWith('/preview')));

  const document = { v: 1, kind: 'je-media-tags-user', settings: { TagLayout: 'bands', TagGroupCaps: { Genre: 2 }, QualityTagsEnabled: true, Foo: 1 } };
  h.paste(JSON.stringify(document));
  h.click(h.action('next'));
  await h.settle();
  assert.deepEqual(h.requests.find(r => r.path.endsWith('/preview')).body, document, 'the document goes to the server as it is');
  const changed = Array.from(h.dialog().querySelectorAll('.je-pt-change .je-pt-field'), el => el.textContent);
  assert.deepEqual(changed, ['Tag Layout', 'Tag Group Caps']);
  assert.equal(h.dialog().querySelector('.je-pt-summary').textContent, 'tag_portable_changes_count:2');
  assert.deepEqual(Array.from(h.dialog().querySelectorAll('.je-pt-skip .je-pt-field'), el => el.textContent), ['Foo']);
  assert.equal(h.dialog().querySelector('.je-pt-skip .je-pt-reason').textContent.trim(), 'tag_portable_skip_unknown');
  assert.equal(h.server.settings.TagLayout, 'corners', 'nothing saved before Apply');

  h.click(h.action('apply'));
  await h.settle(8);
  // Saved through the normal settings save, only the changed fields different.
  assert.equal(h.server.settings.TagLayout, 'bands');
  assert.deepEqual(h.server.settings.TagGroupCaps, { Genre: 2 });
  assert.equal(h.server.settings.QualityTagsEnabled, true);
  assert.equal(h.server.settings.Foo, undefined, 'skipped fields are never applied');
  // The open section shows the new settings, with Undo.
  assert.equal(h.dialog(), null);
  assert.equal(h.JE.currentSettings.tagLayout, 'bands');
  const undo = h.$('[data-tp-undo]');
  assert.equal(undo.hidden, false);
  assert.match(undo.textContent, /tag_portable_applied:2/);
  assert.equal(h.document.activeElement, undo.querySelector('button'), 'focus is on Undo');
  assert.ok(h.$('input[name="jeTagLayout"][value="bands"]').checked, 'the layout tiles read the imported layout');

  h.click(undo.querySelector('button'));
  await h.settle(8);
  assert.equal(h.server.settings.TagLayout, 'corners');
  assert.equal(h.server.settings.TagGroupCaps, null);
  assert.equal(h.$('[data-tp-undo]').hidden, true, 'Undo is offered once');
});

test('on a phone, whose panel opens on the section list, an import leaves it in its section, at the Undo', async t => {
  const h = setup(t);
  const { matchMedia } = h.window;
  h.window.matchMedia = (query) => ({ matches: query === '(max-width: 760px)', addEventListener() {}, removeEventListener() {} });
  // As in production: the section's code is a group of its own, built in once the section is wanted.
  h.JE.loader = { ensure: async () => {} };
  t.after(() => { h.window.matchMedia = matchMedia; delete h.JE.loader; });
  await h.open();
  assert.equal(h.$('.je-pane.active'), null, 'on the section list');
  h.click(h.$('.je-panel-nav-items [data-tab="media-tags"]'));
  await h.settle();
  h.click(h.$('[data-tp="import"]'));
  await h.settle();
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-user', settings: { TagLayout: 'bands' } }));
  h.click(h.action('next'));
  await h.settle();
  h.click(h.action('apply'));
  await h.settle(8);
  assert.equal(h.server.settings.TagLayout, 'bands');
  assert.ok(h.$('.je-panel-body').classList.contains('je-pane-open'));
  assert.equal(h.$('.je-pane.active')?.dataset.pane, 'media-tags');
  assert.equal(h.$('#jeMthPanel-layout').hidden, false);
  assert.equal(h.document.activeElement, h.$('[data-tp-undo] button'), 'focus is on Undo');
});

test('a document the server refuses as a whole says why and applies nothing', async t => {
  const h = setup(t, { preview: () => ({ error: 'newer' }) });
  await h.open();
  h.click(h.$('[data-tp="import"]'));
  await h.settle();
  h.paste(JSON.stringify({ v: 9, kind: 'je-media-tags-user', settings: { TagLayout: 'bands' } }));
  h.click(h.action('next'));
  await h.settle();
  assert.equal(h.status(), 'tag_portable_error_newer');
  assert.equal(h.action('apply'), null);
  // The panel's own settings are saved before the check (as for Export); nothing of the document is.
  assert.ok(!h.requests.some(r => r.type === 'POST' && r.path.endsWith('/settings-document') && r.body.TagLayout !== 'corners'));
  assert.equal(h.server.settings.TagLayout, 'corners');
});

test('a file over the size limit is called too large, not "something went wrong", whoever refuses it', async t => {
  const document = length => ({ v: 1, kind: 'je-media-tags-preset', name: 'Long', settings: { TagLayout: 'x'.repeat(length) } });
  // A proxy in front of the server has a limit of its own and answers with a page.
  const page = () => ({ status: 413, json: async () => { throw new SyntaxError('<html>'); } });
  const h = setup(t, { refuse: page });
  await h.open();
  for (const button of ['import', 'import-preset']) {
    const sent = () => h.requests.filter(r => r.type === 'POST' && /media-tags\/(preview|presets)$/.test(r.path)).length;
    h.click(h.$(`[data-tp="${button}"]`)); await h.settle();
    h.paste(JSON.stringify(document(100))); h.click(h.action('next')); await h.settle();
    assert.match(h.status(), /^tag_portable_error_too_large/, `${button}: the proxy`);
    // The server hangs up in the middle of such an upload, and its answer is lost: it is not sent at all.
    const before = sent();
    h.paste(JSON.stringify(document(70_000))); h.click(h.action('next')); await h.settle();
    assert.match(h.status(), /^tag_portable_error_too_large/, `${button}: longer than the server reads`);
    assert.equal(sent(), before);
    h.click(h.action('cancel')); await h.settle();
  }
});

test('applying a preset previews it first; Share copies it under its shown name', async t => {
  const h = setup(t);
  await h.open();
  h.click(h.$('[data-tp-source="builtIn"] [data-tp="apply"]'));
  await h.settle();
  const posted = h.requests.find(r => r.path.endsWith('/preview')).body;
  assert.deepEqual(posted, { v: 1, kind: 'je-media-tags-preset', name: 'tag_presets_builtin_cinephile', description: 'tag_presets_builtin_cinephile_desc', settings: CINEPHILE.settings });
  assert.deepEqual(Array.from(h.dialog().querySelectorAll('.je-pt-change .je-pt-field'), el => el.textContent), ['Awards Tags Enabled']);
  h.click(h.action('cancel'));
  assert.equal(h.dialog(), null);
  assert.notEqual(h.server.settings.AwardsTagsEnabled, true, 'cancelled: nothing applied');

  h.click(h.$('[data-tp-source="builtIn"] [data-tp="share"]'));
  await h.settle();
  const shared = JSON.parse(h.copies.at(-1));
  assert.equal(shared.kind, 'je-media-tags-preset');
  assert.equal(shared.name, 'tag_presets_builtin_cinephile');
  assert.equal(shared.id, undefined, 'a shared preset carries no server id');
});

test('save as preset needs a name, stores the export and lists it; delete removes it; a full list stops saving', async t => {
  const h = setup(t);
  await h.open();
  h.click(h.$('[data-tp="save-preset"]'));
  h.click(h.action('save'));
  await h.settle();
  assert.equal(h.status(), 'tag_portable_error_name');
  h.dialog().querySelector('#jePtName').value = '  Evening ';
  h.dialog().querySelector('#jePtDesc').value = 'Dim and quiet';
  h.click(h.action('save'));
  await h.settle(8);
  const saved = h.requests.find(r => r.type === 'POST' && r.path.endsWith('/media-tags/presets')).body;
  assert.deepEqual(saved, { v: 1, kind: 'je-media-tags-preset', name: 'Evening', description: 'Dim and quiet', settings: { TagLayout: 'corners', QualityTagsEnabled: true } });
  assert.equal(h.dialog(), null);
  assert.deepEqual(h.names('mine'), ['Evening']);

  h.click(h.$('[data-tp-source="mine"] [data-tp="delete"]'));
  await h.settle(6);
  assert.ok(h.requests.some(r => r.type === 'DELETE' && r.path.endsWith('/media-tags/presets/p1')));
  assert.deepEqual(h.names('mine'), []);
  assert.ok(h.$('[data-tp-source="mine"]').textContent.includes('tag_presets_none_yet'));

  // Ten presets: Save and Import are off.
  h.server.mine = Array.from({ length: 10 }, (_, i) => ({ id: `x${i}`, name: `P${i}`, description: '', settings: { TagGap: 'tight' } }));
  h.JE.internals.enhancedUi.mediaTagsHub.dispose();
  h.$('#closeSettingsPanel').click();
  await h.open();
  assert.equal(h.$('[data-tp="save-preset"]').disabled, true);
  assert.equal(h.$('[data-tp="import-preset"]').disabled, true);
  assert.match(h.$('[data-tp="save-preset"]').title, /tag_presets_full:10/);
});

test('import preset adds a shared preset to your list and reports what it dropped', async t => {
  const h = setup(t);
  await h.open();
  h.click(h.$('[data-tp="import-preset"]'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-preset', settings: { TagScale: 'larger' } }));
  h.click(h.action('next'));
  await h.settle();
  assert.equal(h.status(), 'tag_portable_error_name', 'a preset needs a name');
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-preset', name: 'Shared', settings: { TagScale: 'larger', Foo: 1 } }));
  h.click(h.action('next'));
  await h.settle(8);
  assert.deepEqual(h.names('mine'), ['Shared']);
  // Something was dropped: the dialog stays to say what.
  assert.ok(h.dialog().textContent.includes('tag_presets_saved:Shared'));
  assert.deepEqual(Array.from(h.dialog().querySelectorAll('.je-pt-skip .je-pt-field'), el => el.textContent), ['Foo']);
  assert.equal(h.dialog().querySelector('.je-pt-summary[data-je-summary]'), null);
});

test('a second click on Import preset while it is saved stores one preset; a refused one can be sent again', async t => {
  const h = setup(t);
  await h.open();
  h.click(h.$('[data-tp="import-preset"]'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-preset', name: 'Shared', settings: { TagScale: 'larger' } }));
  const next = h.action('next');
  const posts = () => h.requests.filter(r => r.type === 'POST' && r.path.endsWith('/media-tags/presets')).length;
  h.server.mine = Array.from({ length: 10 }, (_, n) => ({ v: 1, kind: 'je-media-tags-preset', id: `p${n}`, name: `P${n}`, settings: {} }));
  next.click(); next.click();
  assert.equal(next.disabled, true, 'it shows that it is working');
  await h.settle(8);
  assert.equal(posts(), 1);
  assert.equal(h.status(), 'tag_portable_error_full:10');
  assert.equal(next.disabled, false);
  h.server.mine = [];
  next.click(); next.click();
  await h.settle(8);
  assert.equal(posts(), 2);
  assert.deepEqual(h.names('mine'), ['Shared']);
});

test('Share pressed twice reads Copied for its time and then Share again', async t => {
  const h = setup(t), wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  await h.open();
  const share = h.$('[data-tp-source="builtIn"] [data-tp="share"]');
  h.click(share); await h.settle();
  assert.equal(share.textContent, 'tag_portable_copied');
  await wait(1000);
  h.click(share); await h.settle();
  await wait(1000);
  assert.equal(share.textContent, 'tag_portable_copied', 'the second click gets its full time');
  await wait(1000);
  assert.equal(share.textContent, 'tag_presets_share');
});

const pluginRoot = new URL('../../../Jellyfin.Plugin.JellyfinEnhanced/', import.meta.url);

/**
 * The nullable personal fields a user document carries: Shared/MediaTags/MediaTagsPortable.cs
 * UserFields that JellyfinEnhancedUserSettings declares nullable (null = follow the
 * server). Read from the sources so a new nullable field is covered here too.
 * @returns {string[]}
 */
function nullablePortableFields() {
  const portable = readFileSync(new URL('Shared/MediaTags/MediaTagsPortable.cs', pluginRoot), 'utf8');
  const fields = [...portable.match(/UserFields = new\[\]\s*\{([\s\S]*?)\};/)[1].matchAll(/"(\w+)"/g)].map(m => m[1]);
  const config = readFileSync(new URL('Configuration/UserConfiguration.cs', pluginRoot), 'utf8');
  const start = config.indexOf('class JellyfinEnhancedUserSettings');
  const body = config.slice(start, config.indexOf('\n    public class ', start));
  const nullable = new Set([...body.matchAll(/public\s+[\w<>[\], ]+\?\s+(\w+)\s*\{/g)].map(m => m[1]));
  // Rules/locks are server-specific; date context is captured by the browser, not a portable preference.
  const excluded = new Set(['TagLookRules', 'TagLayoutLocks', 'NativePosterDateLocale', 'NativePosterTimeZone']);
  const expected = [...nullable].filter(f => !excluded.has(f));
  assert.deepEqual(fields.filter(f => nullable.has(f)).sort(), expected.sort(), 'every nullable Media Tags preference is portable');
  return fields.filter(f => nullable.has(f));
}

/** An explicit value for every nullable portable field, unlike the administrator's below. */
const EXPLICIT = {
  UseNativePosterTags: false,
  ShowEditionTag: false, EditionTagOrder: 1, ShowLowQualitySourceTag: true,
  ResolutionTagOrder: 7, SourceTagOrder: 6, DynamicRangeTagOrder: 5, SpecialFormatTagOrder: 4, VideoCodecTagOrder: 3, AudioInfoTagOrder: 2,
  ShowRuntimeTag: true, ShowAspectRatioTag: true, ShowFrameRateTag: true, ShowVersionsTag: true, ShowBitrateTag: true,
  RuntimeTagOrder: 10, AspectRatioTagOrder: 9, FrameRateTagOrder: 8, VersionsTagOrder: 11, BitrateTagOrder: 1,
  QualityAudioDisplayMode: 'all', QualityVideoCodecDisplayMode: 'all', QualityHdrDisplayMode: 'all', QualityMinimumResolution: '4k', QualityHideSdr: true,
  SeriesQualityAggregation: 'mixed',
  RatingTagsSources: ['community'],
  LanguageTagsPriority: ['ja', 'en'], LanguageTagsPriorityStrict: true,
  TagLayouts: { Summary: { Groups: [{ Group: 'language', Slot: 'pill' }] } }, TagGroupOrder: ['genre', 'quality'], TagGroupCaps: { Genre: 2 },
  TagGroupScopes: { Genre: { Episodes: false } },
  TagScale: 'larger', TagGap: 'roomy', TagEdgeSpacing: 'tight', TagStylePreset: 'poster',
  TagShapeOverrides: { Landscape: { Layout: 'bands', Density: 'compact' } },
  TagKindLooks: [{ Kind: 'resolution', Opacity: 50, Scale: 150 }],
};

/** Administrator values the inherited fields resolve to (none the built-in fallback). */
const ADMIN = {
  ShowEditionTag: true, EditionTagOrder: 3, ShowLowQualitySourceTag: false,
  ResolutionTagOrder: 2, SourceTagOrder: 1, DynamicRangeTagOrder: 4, SpecialFormatTagOrder: 5, VideoCodecTagOrder: 7, AudioInfoTagOrder: 6,
  ShowRuntimeTag: false, ShowAspectRatioTag: false, ShowFrameRateTag: false, ShowVersionsTag: false, ShowBitrateTag: false, RuntimeTagOrder: 8, AspectRatioTagOrder: 10, FrameRateTagOrder: 9, VersionsTagOrder: 11, BitrateTagOrder: 12,
  QualityAudioDisplayMode: 'highest', QualityVideoCodecDisplayMode: 'highest', QualityHdrDisplayMode: 'highest', QualityMinimumResolution: '1080p', QualityHideSdr: false,
  SeriesQualityAggregation: 'best', LanguageTagsPriority: 'fr', LanguageTagsPriorityStrict: true, TagScale: 'smaller', TagGap: 'tight',
};

/** Import a document through the hub's dialog and apply it. */
async function importAndApply(h, settings) {
  h.click(h.$('[data-tp="import"]'));
  await h.settle();
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-user', settings }));
  h.click(h.action('next'));
  await h.settle();
  h.click(h.action('apply'));
  await h.settle(12);
}

test('Undo of an import over an inherited aggregation leaves it inherited, also after later saves', async t => {
  const h = setup(t, { stored: { SeriesQualityAggregation: null, TagGap: null }, plugin: { SeriesQualityAggregation: 'best' } });
  await h.open();
  assert.equal(h.JE.currentSettings.seriesQualityAggregation, 'best', 'shown as the administrator\'s');
  await importAndApply(h, { SeriesQualityAggregation: 'mixed', TagGap: 'roomy' });
  assert.equal(h.server.settings.SeriesQualityAggregation, 'mixed');
  assert.equal(h.server.settings.TagGap, 'roomy');

  h.click(h.$('[data-tp-undo] button'));
  await h.settle(16);
  assert.equal(h.server.settings.SeriesQualityAggregation, null, 'inherited again, not pinned to "best"');
  assert.equal(h.server.settings.TagGap, null);
  assert.equal(h.JE.currentSettings.seriesQualityAggregation, 'best', 'still shown resolved');

  // Any later save keeps it inherited; the administrator's next choice applies.
  h.JE.currentSettings.tagsHideOnHover = true;
  await h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
  assert.equal(h.server.settings.TagsHideOnHover, true);
  assert.equal(h.server.settings.SeriesQualityAggregation, null);

  // The next import reads it as the server default.
  h.click(h.$('[data-tp="import"]'));
  await h.settle();
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-user', settings: { SeriesQualityAggregation: 'mixed' } }));
  h.click(h.action('next'));
  await h.settle();
  assert.equal(h.dialog().querySelector('.je-pt-from').textContent, 'tag_portable_value_inherit');
});

test('every nullable personal field stays inherited through opening, an import, Undo, reopening and later saves', async t => {
  const fields = nullablePortableFields();
  assert.deepEqual(fields.slice().sort(), Object.keys(EXPLICIT).sort(), 'EXPLICIT names every nullable field of a user document');
  const stored = Object.fromEntries(fields.map(f => [f, null]));
  const h = setup(t, { stored, plugin: ADMIN });
  await h.open();
  const unset = () => fields.filter(f => h.server.settings[f] !== null && h.server.settings[f] !== undefined);

  // Ordinary saves (a pane switch, another setting) never pin today's defaults.
  h.click(h.$('.je-panel-nav-items .tab-button'));
  h.JE.currentSettings.tagsHideOnHover = true;
  await h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
  assert.equal(h.server.settings.TagsHideOnHover, true, 'the document was saved');
  assert.deepEqual(unset(), [], 'nothing pinned by an ordinary save');

  await importAndApply(h, EXPLICIT);
  for (const field of fields) assert.deepEqual(h.server.settings[field], EXPLICIT[field], `${field} imported`);

  h.click(h.$('[data-tp-undo] button'));
  await h.settle(16);
  assert.deepEqual(unset(), [], 'Undo restores inheritance for every nullable field');

  // Reopen once more and save again: still inherited.
  h.$('#closeSettingsPanel').click();
  await h.open();
  h.click(h.$('.je-panel-nav-items .tab-button'));
  h.JE.currentSettings.tagsHideOnHover = false;
  await h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
  assert.equal(h.server.settings.TagsHideOnHover, false);
  assert.deepEqual(unset(), []);
  // Shown as the administrator's choices meanwhile.
  assert.equal(h.JE.currentSettings.seriesQualityAggregation, 'best');
  assert.equal(h.JE.currentSettings.resolutionTagOrder, 2);
  assert.equal(h.JE.currentSettings.showLowQualitySourceTag, false);
});

test('an import of the administrator\'s own value is kept as the user\'s choice', async t => {
  const h = setup(t, { stored: { SeriesQualityAggregation: null, ResolutionTagOrder: null }, plugin: { SeriesQualityAggregation: 'best', ResolutionTagOrder: 2 } });
  await h.open();
  await importAndApply(h, { SeriesQualityAggregation: 'best', ResolutionTagOrder: 2 });
  assert.equal(h.server.settings.SeriesQualityAggregation, 'best', 'explicit even though it equals the default');
  assert.equal(h.server.settings.ResolutionTagOrder, 2);
  h.JE.currentSettings.tagsHideOnHover = true;
  await h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
  assert.equal(h.server.settings.SeriesQualityAggregation, 'best');
});

// ── The open section takes over an import, and its Undo ───────────────

/** All that the section shows of the settings: every control's state, and every text, in their order. */
function shownBy(h) {
  const own = '#jeMthPresets, #jeMthPortable, #jeMthLive, #jeMthPreview, #jeMthStrip, .je-tag-looks-side';
  return Array.from(h.$('#jeMediaTagsHub').querySelectorAll('*')).filter(el => !el.closest(own)).map((el) => {
    const text = el.children.length ? '' : el.textContent.trim();
    const state = ['checked', 'value', 'disabled'].filter(key => key in el).map(key => `${key}=${el[key]}`);
    return `${el.tagName}#${el.id}.${el.dataset.catKey ?? el.dataset.source ?? el.dataset.group ?? ''} ${state.join(' ')}${el.hidden ? ' hidden' : ''} ${text}`;
  });
}

/** Where two of them differ, by their place, so that a failure names the control. */
const differences = (a, b) => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => a[i] === b[i] ? null : `${a[i]} | ${b[i]}`).filter(Boolean).slice(0, 12);

/** What an import can change beside the nullable fields. */
const SWITCHES = {
  QualityTagsEnabled: false, GenreTagsEnabled: true, StatusTagsEnabled: false, PeopleTagsEnabled: true, TagsHideOnHover: true,
  TagLayout: 'bands', TagLabelDensity: 'compact', StatusTagsTrending: false, StatusTagsScenes: true, RatingTagsMinScore: 7, RatingTagsColorByScore: true,
  LanguageTagsStyle: 'codes', LanguageTagsCountBadge: 'only', LanguageTagsShowSubtitles: true, QualityTagsPreferredAudioLanguage: 'ja',
};

test('an import and its Undo change the open section into exactly what a newly built one shows, without building it', async t => {
  const h = setup(t, { stored: Object.fromEntries(nullablePortableFields().map(f => [f, null])), plugin: { ...ADMIN, NativePosterTagsEnabled: true, TagStylesAllowUserPreset: true } });
  await h.open();
  const before = shownBy(h), hub = h.$('#jeMediaTagsHub'), genre = h.$('.je-tge-row[data-group="genre"]');
  h.click(genre.querySelector('.je-tge-expand'));
  const built = [];
  const build = h.JE.internals.enhancedUi.wireMediaTagsHub;
  h.JE.internals.enhancedUi.wireMediaTagsHub = (ctx) => { built.push(1); build(ctx); };
  t.after(() => { h.JE.internals.enhancedUi.wireMediaTagsHub = build; });
  const asked = h.requests.length;
  await importAndApply(h, { ...EXPLICIT, ...SWITCHES });
  assert.equal(h.$('#jeMediaTagsHub'), hub, 'the same section');
  assert.equal(h.$('.je-tge-row[data-group="genre"]'), genre, 'with the same rows');
  assert.equal(genre.querySelector('.je-tge-body').hidden, false, 'and what was open is open');
  assert.equal(built.length, 0);
  // The settings before the check, the check itself, and the settings with the import.
  assert.deepEqual(h.requests.slice(asked).map(r => `${r.type} ${r.path.split('/').pop()}`).filter(r => r !== 'POST settings-document'), ['POST preview']);
  h.click(genre.querySelector('.je-tge-expand'));
  const inPlace = shownBy(h);
  assert.notDeepEqual(inPlace, before);
  assert.ok(h.document.body.classList.contains('je-tags-hide-on-hover'), 'the cards follow too');

  h.$('#closeSettingsPanel').click();
  await h.open();
  assert.equal(built.length, 1, 'this one is built');
  assert.deepEqual(differences(inPlace, shownBy(h)), []);

  const again = h.$('#jeMediaTagsHub');
  h.click(h.$('[data-tp-undo] button'));
  await h.settle(8);
  assert.equal(h.$('#jeMediaTagsHub'), again);
  assert.equal(built.length, 1);
  assert.deepEqual(differences(shownBy(h), before), [], 'Undo leads back to where it began');
  assert.equal(h.document.body.classList.contains('je-tags-hide-on-hover'), false);
});

test('an imported lowest score that is none of the usual ones is shown in the open section, and stays when another rating option is changed', async t => {
  const h = setup(t);
  await h.open();
  const minimum = h.$('[data-rating-minimum]'), listed = () => Array.from(minimum.options, o => o.value);
  const usual = listed();
  await importAndApply(h, { RatingTagsMinScore: 7.5 });
  assert.equal(minimum.value, '7.5');
  const color = h.$('[data-rating-color]');
  color.checked = !color.checked;
  color.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  await h.settle(8);
  assert.equal(h.server.settings.RatingTagsMinScore, 7.5);
  h.click(h.$('[data-tp="undo"]'));
  await h.settle(12);
  assert.deepEqual([minimum.value, listed()], ['0', usual], 'Undo leads back to the usual ones');
});

test('an import is shown before the server has answered; refused, it is taken back, said, and offered again', async t => {
  const h = setup(t);
  await h.open();
  await importDocument(h, { TagLayout: 'bands', AwardsTagsEnabled: true });
  let answer;
  h.flags.saveGate = new Promise(resolve => { answer = resolve; });
  const chosen = () => h.$('input[name="jeTagLayout"]:checked').value;
  h.click(h.action('apply'));
  assert.equal(h.dialog(), null, 'the dialog goes with the press');
  assert.match(h.$('[data-tp-undo]').textContent, /tag_portable_applied:2/);
  assert.equal(h.document.activeElement, h.$('[data-tp-undo] [data-tp="undo"]'));
  await h.settle();
  assert.equal(chosen(), 'bands');
  assert.equal(h.$('#awardsTagsToggle').checked, true);

  h.flags.failSave = true;
  answer();
  await h.settle(8);
  assert.equal(chosen(), 'corners', 'nothing stays that was not saved');
  assert.equal(h.$('#awardsTagsToggle').checked, false);
  assert.match(h.$('[data-tp-undo]').textContent, /tag_portable_apply_failed/);
  assert.equal(h.document.activeElement, h.$('[data-tp-undo] [data-tp="again"]'), 'the focus stays on what is offered');

  h.flags.failSave = false;
  h.flags.saveGate = null;
  h.click(h.$('[data-tp="again"]'));
  await h.settle(8);
  assert.equal(h.server.settings.TagLayout, 'bands');
  assert.equal(chosen(), 'bands');
  assert.ok(h.$('[data-tp-undo] [data-tp="undo"]'), 'with its Undo');
});

test('an import undone while it was on its way leaves the settings as they were, whatever the server answers', async t => {
  for (const refused of [false, true]) {
    const h = setup(t);
    await h.open();
    await importDocument(h, { TagLayout: 'bands' });
    let answer;
    h.flags.saveGate = new Promise(resolve => { answer = resolve; });
    h.flags.failSave = refused;
    h.click(h.action('apply'));
    await h.settle();
    h.click(h.$('[data-tp="undo"]'));
    await h.settle();
    assert.equal(h.$('input[name="jeTagLayout"]:checked').value, 'corners', 'undone with the press');
    h.flags.saveGate = null;
    answer();
    await h.settle(12);
    assert.equal(h.server.settings.TagLayout, 'corners');
    assert.equal(h.JE.currentSettings.tagLayout, 'corners');
    assert.equal(h.$('input[name="jeTagLayout"]:checked').value, 'corners');
    assert.equal(h.$('[data-tp-undo]').hidden, true, 'nothing left to say');
    h.$('#closeSettingsPanel').click();
  }
});

// ── Undo and what was chosen after the import ────────────────────────

/** The stored value without its empty parts and whatever the spelling of its keys (the server and the panel write the same one differently). */
function plain(value) {
  if (Array.isArray(value)) return value.map(plain);
  if (value === null || typeof value !== 'object') return value ?? null;
  const parts = Object.entries(value).map(([key, part]) => [key[0].toLowerCase() + key.slice(1), plain(part)]).filter(([, part]) => part !== null);
  return parts.length ? Object.fromEntries(parts) : null;
}

/** Use a control of the open section, as a person does. */
async function use(h, selector, type, set = {}) {
  const el = h.$(selector);
  assert.ok(el, `${selector} exists`);
  Object.assign(el, set);
  el.dispatchEvent(new h.window.Event(type, { bubbles: true, cancelable: true }));
  await h.settle(8);
}
const LIST_ROWS = '.je-mth-shape[data-shape="list"] [data-shape-action="enabled"]';
const undoImport = async (h) => { h.click(h.$('[data-tp="undo"]')); await h.settle(12); };

test('Undo of an import keeps the look chosen for list rows after it, and takes back the look for wide pictures', async t => {
  const h = setup(t);
  await h.open();
  await importAndApply(h, { TagShapeOverrides: { Landscape: { Layout: 'bands' }, List: null } });
  assert.deepEqual(plain(h.server.settings.TagShapeOverrides), { landscape: { layout: 'bands' } });
  await use(h, LIST_ROWS, 'change', { checked: true });
  const chosen = plain(h.server.settings.TagShapeOverrides).list;
  assert.ok(chosen, 'the choice for list rows is stored');
  await undoImport(h);
  assert.deepEqual(plain(h.server.settings.TagShapeOverrides), { list: chosen });
  assert.equal(h.$(LIST_ROWS).checked, true, 'and shown');
});

test('Undo of an import keeps the look chosen for list rows after it, beside the administrator\'s look for wide pictures', async t => {
  const h = setup(t, { plugin: { TagShapeOverrides: { Landscape: { Layout: 'caption' } } } });
  await h.open();
  await importAndApply(h, { TagShapeOverrides: { Landscape: { Layout: 'bands' }, List: null } });
  await use(h, LIST_ROWS, 'change', { checked: true });
  const chosen = plain(h.server.settings.TagShapeOverrides).list;
  await undoImport(h);
  assert.deepEqual(plain(h.server.settings.TagShapeOverrides), { landscape: { layout: 'caption' }, list: chosen });
});

test('Undo of an import takes back each part of it, and leaves each part that was changed after it', async t => {
  const h = setup(t, { stored: { TagGroupCaps: { Genre: 1 }, TagGap: 'tight' } });
  await h.open();
  await importAndApply(h, {
    TagLayout: 'bands', TagGap: 'roomy', TagGroupCaps: { Genre: 2, Language: 2 }, TagGroupScopes: { Genre: { Episodes: false }, Language: { Episodes: false } },
    TagLayouts: { Bands: { Groups: [{ Group: 'genre', Slot: 'top' }, { Group: 'language', Slot: 'top' }] } },
    TagKindLooks: [{ Kind: 'resolution', Opacity: 50, Scale: 150 }, { Kind: 'genre', Opacity: 40, Scale: 100 }],
  });
  await use(h, '.je-tge-row[data-group="language"] .je-tge-step[data-step="1"]', 'click');
  await use(h, '[data-je-scope-group="genre"][data-je-scope="movies"]', 'change', { checked: false });
  await use(h, '.je-tge-row[data-group="language"] .je-tge-pill[data-slot="bottom"]', 'click');
  await use(h, '[data-je-kind="genre"] input', 'change', { value: '60' });
  await chooseLayout(h, 'caption');
  await undoImport(h);
  const now = h.server.settings;
  assert.deepEqual(['TagLayout', 'TagGap', 'TagGroupCaps', 'TagGroupScopes', 'TagLayouts', 'TagKindLooks'].map((field) => plain(now[field])), [
    'caption', 'tight', { genre: 1, language: 3 }, { genre: { movies: false } },
    { bands: { groups: [{ group: 'language', slot: 'bottom' }] } }, [{ kind: 'genre', opacity: 60, scale: 100 }],
  ]);
});

test('an Undo the server refused, tried again, keeps what was chosen in between', async t => {
  const h = setup(t);
  await h.open();
  await importAndApply(h, { TagShapeOverrides: { Landscape: { Layout: 'bands' }, List: null }, TagGap: 'roomy' });
  h.flags.failSave = true;
  await undoImport(h);
  h.flags.failSave = false;
  await use(h, LIST_ROWS, 'change', { checked: true });
  const chosen = plain(h.server.settings.TagShapeOverrides).list;
  h.click(h.$('[data-tp="again"]'));
  await h.settle(12);
  assert.deepEqual(plain(h.server.settings.TagShapeOverrides), { list: chosen });
  assert.notEqual(h.server.settings.TagGap, 'roomy');
});

/** Settings from before the layouts (version 0), which show none of the layout values they hold, and an administrator with looks of their own. */
const BEFORE_LAYOUTS = { TagLayoutSettingsVersion: 0, TagLayout: 'summary', TagGap: 'roomy', TagGroupCaps: { Genre: 1 } };
const ADMIN_LOOKS = {
  TagScale: 'larger', TagGap: 'tight', TagEdgeSpacing: 'flush', TagGroupCaps: { Genre: 4 }, TagShapeOverrides: { Landscape: { Layout: 'caption' } },
  TagKindLooks: [{ Kind: 'resolution', Opacity: 50, Scale: 150 }], TagLookRules: [{ Id: 'r', Enabled: true, When: [{ Field: 'type', Value: 'Movie' }], Layout: 'bands' }],
};
const builtIn = (file) => JSON.parse(readFileSync(new URL(`../../../Jellyfin.Plugin.JellyfinEnhanced/Assets/TagPresets/${file}.json`, import.meta.url), 'utf8')).settings;
const pick = (choice, value) => (h) => use(h, `#jeTag${choice}Choice input[value="${value}"]`, 'change', { checked: true });
for (const [what, choose, document] of [
  ['another layout', (h) => chooseLayout(h, 'caption')],
  ['a density', pick('Density', 'compact'), { TagLayout: 'bands', TagLayoutSettingsVersion: 1 }],
  ['a size for all tags', pick('Scale', 'largest')],
  ['a limit for one group', (h) => use(h, '.je-tge-row[data-group="language"] .je-tge-step[data-step="1"]', 'click'), { TagLayout: 'bands', TagGroupCaps: { Genre: 2 }, TagLayoutSettingsVersion: 1 }],
  ['the size of one tag', async (h) => {
    await use(h, '#jeKindLooksAdd', 'change', { value: 'genre' });
    await use(h, '[data-je-kind="genre"] input', 'change', { value: '60' });
  }],
  ['a look for list rows', (h) => use(h, LIST_ROWS, 'change', { checked: true })],
  ['a look for list rows, after a document without a version', (h) => use(h, LIST_ROWS, 'change', { checked: true }), { TagShapeOverrides: { Landscape: { Layout: 'bands' }, List: null }, TagGap: 'roomy' }],
]) test(`settings from before the layouts: ${what} chosen after an import stays and shows after Undo, as if nothing had been imported`, async t => {
  const outcome = [], byKind = (looks) => plain(looks ?? []).sort((a, b) => a.kind.localeCompare(b.kind));
  for (const imports of [false, true]) {
    const h = setup(t, { stored: BEFORE_LAYOUTS, plugin: ADMIN_LOOKS });
    await h.open();
    if (imports) await importAndApply(h, document ?? builtIn('2-minimal'));
    await choose(h);
    if (imports) await undoImport(h);
    const { layout, density, tagScale, tagGap, edge, caps, order, shapes, kindLooks, slots } = h.JE.core.tagLayout.normalizeSettings(h.JE.currentSettings);
    outcome.push({ shown: structuredClone({ layout, density, tagScale, tagGap, edge, caps, order, shapes, kindLooks, slots }), stored: plain({ ...h.server.settings, TagKindLooks: byKind(h.server.settings.TagKindLooks) }) });
    h.click(h.$('#closeSettingsPanel'));
    await h.settle();
  }
  assert.deepEqual(outcome[1].shown, outcome[0].shown);
  assert.deepEqual(outcome[1].stored, outcome[0].stored);
});

test('settings from before the layouts are exactly the old ones again after Undo, when no layout setting was chosen after the import', async t => {
  const h = setup(t, { stored: BEFORE_LAYOUTS, plugin: ADMIN_LOOKS });
  await h.open();
  await h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
  const before = structuredClone(h.server.settings);
  await importAndApply(h, builtIn('2-minimal'));
  assert.equal(h.server.settings.TagLayoutSettingsVersion, 1);
  await undoImport(h);
  assert.deepEqual(h.server.settings, before);
  assert.equal(before.TagLayoutSettingsVersion, 0);
});

test('Undo leaves placements and limits as Reset put them after the import', async t => {
  for (const plugin of [{}, { TagLayouts: { Bands: { Groups: [{ Group: 'genre', Slot: 'top' }] } }, TagGroupCaps: { Genre: 4 } }]) {
    const h = setup(t, { stored: { TagLayouts: { Corners: { Groups: [{ Group: 'quality', Slot: 'bl' }] } }, TagGroupCaps: { Genre: 1 }, TagKindLooks: [{ Kind: 'genre', Opacity: 40, Scale: 100 }] }, plugin });
    await h.open();
    await importAndApply(h, { TagLayouts: { Bands: { Groups: [{ Group: 'language', Slot: 'top' }] } }, TagGroupCaps: { Language: 2 }, TagKindLooks: [{ Kind: 'resolution', Opacity: 50, Scale: 150 }] });
    await use(h, '#jeTgeReset', 'click');
    await undoImport(h);
    assert.deepEqual([plain(h.server.settings.TagLayouts), plain(h.server.settings.TagGroupCaps)], [plain(plugin.TagLayouts), plain(plugin.TagGroupCaps)]);
    assert.deepEqual(plain(h.server.settings.TagKindLooks), [{ kind: 'genre', opacity: 40, scale: 100 }], 'Reset leaves these alone: they are the old ones again');
    h.click(h.$('#closeSettingsPanel'));
    await h.settle();
  }
});

// ── Late answers after a sign-in change (astra R4-1) ─────────────────

/** Paste a user document into a fresh Import dialog and ask for its preview. */
async function importDocument(h, settings) {
  h.click(h.$('[data-tp="import"]'));
  await h.settle();
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-user', settings }));
  h.click(h.action('next'));
  await h.settle(12);
}

test('save as preset whose export answers after another user signed in posts nothing for either user', async t => {
  const h = setup(t, { stored: { TagLayout: 'bands' } });
  await h.open();
  let release;
  h.flags.exportGate = new Promise(resolve => { release = resolve; });
  h.click(h.$('[data-tp="save-preset"]'));
  h.dialog().querySelector('#jePtName').value = 'A private preset';
  h.click(h.action('save'));
  await h.settle(10);
  assert.ok(h.requests.some(r => r.path.includes('/user-a/media-tags/export')), 'the export is on its way for user A');

  h.switchUser('user-b', { TagLayoutSettingsVersion: 1, TagLayout: 'minimal' });
  await h.settle(6);
  release({ v: 1, kind: 'je-media-tags-user', settings: { TagLayout: 'bands' } });
  await h.settle(15);
  assert.deepEqual(h.requests.filter(r => r.type === 'POST' && r.path.endsWith('/media-tags/presets')), [], 'no preset is posted, least of all into B\'s list');
  assert.deepEqual(h.account('user-b').mine, []);
  assert.deepEqual(h.account('user-a').mine, []);
});

for (const [name, back] of [
  ['another user', (h) => h.switchUser('user-b', { TagLayoutSettingsVersion: 1, TagLayout: 'minimal' })],
  ['another user and back again', (h) => { h.switchUser('user-b', { TagLayoutSettingsVersion: 1, TagLayout: 'minimal' }); h.switchUser('user-a'); }],
  ['the same user id on another server', (h) => h.switchUser('user-a', { TagLayoutSettingsVersion: 1, TagLayout: 'minimal' }, { server: 'server-b' })],
]) {
  test(`an import whose save answers after a sign-in change (${name}) offers no Undo to the next session`, async t => {
    const h = setup(t);
    await h.open();
    await importDocument(h, { TagLayout: 'bands' });
    let release;
    h.flags.saveGate = new Promise(resolve => { release = resolve; });
    h.click(h.action('apply'));
    await h.settle(8);
    back(h);
    await h.settle(6);
    h.flags.saveGate = null;
    release();
    await h.settle(12);
    assert.equal(h.account('user-a').settings.TagLayout, 'bands', 'A\'s own save still lands in A\'s settings');

    // The next session opens the panel (and the stale one is still on screen too).
    const posts = h.requests.length;
    h.$('#closeSettingsPanel')?.click();
    await h.open();
    const bar = h.$('[data-tp-undo]');
    assert.equal(bar.hidden, true, 'no Undo from the previous session');
    assert.equal(bar.querySelector('[data-tp="undo"]'), null);
    assert.equal(h.requests.slice(posts).filter(r => r.type === 'POST').length, 0, 'nothing written for the next session');
  });
}

test('an import save that fails after another user signed in leaves that user\'s settings alone', async t => {
  const h = setup(t);
  await h.open();
  await importDocument(h, { UseNativePosterTags: false });
  let release;
  h.flags.saveGate = new Promise(resolve => { release = resolve; });
  h.click(h.action('apply'));
  await h.settle(8);
  h.switchUser('user-b', { TagLayoutSettingsVersion: 1, TagLayout: 'minimal', UseNativePosterTags: true });
  const userB = h.JE.userConfig;
  await h.settle(4);
  h.flags.saveGate = null;
  h.flags.failSave = true;
  release();
  await h.settle(12);
  h.flags.failSave = false;
  assert.equal(userB.settings.useNativePosterTags, true, 'the rollback of A\'s import never reaches B\'s configuration');
  assert.equal(h.JE.currentSettings.tagLayout, 'minimal');
});

test('an import that finishes after its panel was closed still offers Undo in the same session', async t => {
  const h = setup(t);
  await h.open();
  await importDocument(h, { TagLayout: 'bands' });
  let release;
  h.flags.saveGate = new Promise(resolve => { release = resolve; });
  h.click(h.action('apply'));
  await h.settle(8);
  h.$('#closeSettingsPanel').click();
  await h.settle(4);
  h.flags.saveGate = null;
  release();
  await h.settle(12);
  assert.equal(h.server.settings.TagLayout, 'bands');
  if (!h.$('#jeMediaTagsHub')) await h.open();
  const bar = h.$('[data-tp-undo]');
  assert.equal(bar.hidden, false, 'Undo is offered to the session that imported');
  h.click(bar.querySelector('[data-tp="undo"]'));
  await h.settle(12);
  assert.equal(h.server.settings.TagLayout, 'corners', 'and it undoes');
});

// ── Settings not saved yet (astra R4-2, R4-3 = opus 2) ───────────────

/** Choose a layout tile on the Layout tab, as a click does (it saves at once). */
async function chooseLayout(h, value) {
  const tile = h.$(`input[name="jeTagLayout"][value="${value}"]`);
  assert.ok(tile, `the ${value} tile exists`);
  tile.checked = true;
  tile.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  await h.settle(8);
}

const fieldsListed = (h) => Array.from(h.dialog().querySelectorAll('.je-pt-change .je-pt-field'), el => el.textContent);

test('import waits for a layout save still on its way before asking for the preview, then applies the document', async t => {
  const h = setup(t);
  await h.open();
  let release;
  h.flags.saveGate = new Promise(resolve => { release = resolve; });
  await chooseLayout(h, 'bands');
  await importDocument(h, { TagLayout: 'corners', TagGap: 'tight' });
  assert.ok(!h.requests.some(r => r.path.endsWith('/preview')), 'no preview while the save is on its way');
  assert.equal(h.status(), 'tag_portable_checking');
  h.flags.saveGate = null;
  release();
  await h.settle(12);
  assert.deepEqual(fieldsListed(h), ['Tag Layout', 'Tag Gap'], 'compared with the settings the panel shows');
  h.click(h.action('apply'));
  await h.settle(20);
  assert.equal(h.server.settings.TagLayout, 'corners', 'the document\'s layout is applied');
  assert.equal(h.server.settings.TagGap, 'tight');
  assert.equal(h.JE.currentSettings.tagLayout, 'corners');
  assert.equal(h.$('[data-tp-undo]').hidden, false);
});

test('import refuses while a layout save failed, says so, and checks again once it saves', async t => {
  const h = setup(t);
  h.expectConsoleError(/Failed to save settings.json/);
  await h.open();
  h.flags.failSave = true;
  await chooseLayout(h, 'bands');
  await importDocument(h, { TagLayout: 'corners', TagGap: 'tight' });
  assert.equal(h.status(), 'tag_portable_import_unsaved');
  assert.ok(!h.requests.some(r => r.path.endsWith('/preview')), 'not previewed against settings the panel does not show');
  assert.ok(h.dialog().querySelector('[data-pt-paste]'), 'the pasted document stays for another try');
  assert.equal(h.JE.currentSettings.tagLayout, 'bands', 'the panel keeps the edit');

  h.flags.failSave = false;
  h.click(h.action('next'));
  await h.settle(12);
  assert.deepEqual(fieldsListed(h), ['Tag Layout', 'Tag Gap']);
  h.click(h.action('apply'));
  await h.settle(20);
  assert.equal(h.server.settings.TagLayout, 'corners');
  assert.equal(h.server.settings.TagGap, 'tight');
});

test('applying a preset while a save failed offers Retry, then previews', async t => {
  const h = setup(t);
  h.expectConsoleError(/Failed to save settings.json/);
  await h.open();
  h.flags.failSave = true;
  await chooseLayout(h, 'bands');
  h.click(h.$('[data-tp-source="builtIn"] [data-tp="apply"]'));
  await h.settle(10);
  assert.equal(h.status(), 'tag_portable_import_unsaved');
  assert.ok(!h.requests.some(r => r.path.endsWith('/preview')));
  assert.equal(h.dialog().querySelector('[data-pt-loading]').hidden, true, 'no "Loading" beside the status');
  h.flags.failSave = false;
  h.click(h.action('retry'));
  await h.settle(12);
  assert.deepEqual(fieldsListed(h), ['Tag Layout', 'Awards Tags Enabled']);
});

test('export after a failed save says the settings are not saved, exports nothing, and Retry exports the shown settings', async t => {
  const h = setup(t);
  h.expectConsoleError(/Failed to save settings.json/);
  await h.open();
  h.flags.failSave = true;
  await chooseLayout(h, 'bands');
  h.click(h.$('[data-tp="export"]'));
  await h.settle(12);
  assert.equal(h.status(), 'tag_portable_export_unsaved');
  assert.ok(!h.requests.some(r => r.path.endsWith('/media-tags/export')), 'no export of the stored settings');
  assert.equal(h.dialog().querySelector('[data-pt-loading]').hidden, true, 'no "Loading" beside the status');
  assert.equal(h.action('download'), null);
  assert.equal(h.dialog().querySelector('textarea'), null);
  assert.equal(h.document.activeElement, h.action('retry'));

  h.flags.failSave = false;
  h.click(h.action('retry'));
  await h.settle(12);
  assert.equal(JSON.parse(h.dialog().querySelector('textarea').value).settings.TagLayout, 'bands');
  assert.ok(h.action('download'));
  assert.equal(h.status(), '');
});

test('save as preset after a failed save stores nothing until the settings save, then stores what the panel shows', async t => {
  const h = setup(t);
  h.expectConsoleError(/Failed to save settings.json/);
  await h.open();
  h.flags.failSave = true;
  await chooseLayout(h, 'bands');
  h.click(h.$('[data-tp="save-preset"]'));
  h.dialog().querySelector('#jePtName').value = 'Current';
  h.click(h.action('save'));
  await h.settle(15);
  assert.equal(h.status(), 'tag_presets_save_unsaved');
  assert.deepEqual(h.server.mine, [], 'no preset of the old settings');
  assert.ok(!h.requests.some(r => r.path.endsWith('/media-tags/export')));
  assert.equal(h.action('save').disabled, false, 'Save is the retry');

  h.flags.failSave = false;
  h.click(h.action('save'));
  await h.settle(15);
  assert.equal(h.dialog(), null);
  assert.deepEqual(h.server.mine.map(p => [p.name, p.settings.TagLayout]), [['Current', 'bands']]);
});

test('a layout change after the preview shows the preview again instead of applying the old one', async t => {
  const h = setup(t);
  await h.open();
  // The document's layout is already the user's: only the gap is listed.
  await importDocument(h, { TagLayout: 'corners', TagGap: 'tight' });
  assert.deepEqual(fieldsListed(h), ['Tag Gap']);
  await chooseLayout(h, 'bands');
  h.click(h.action('apply'));
  await h.settle(20);
  assert.equal(h.status(), 'tag_portable_import_changed');
  assert.deepEqual(fieldsListed(h), ['Tag Layout', 'Tag Gap'], 'compared again with the settings the panel shows');
  assert.notEqual(h.server.settings.TagGap, 'tight', 'nothing applied from the old preview');
  h.click(h.action('apply'));
  await h.settle(20);
  assert.equal(h.server.settings.TagLayout, 'corners', 'the document\'s layout, not the edit the old preview missed');
  assert.equal(h.server.settings.TagGap, 'tight');
});

// ── A failed import save and a newer edit (astra R5-1) ───────────────

test('a failed import rolls back only its own fields: a layout chosen while its save was on its way is kept', async t => {
  const h = setup(t);
  await h.open();
  const gapBefore = h.JE.currentSettings.tagGap;
  await importDocument(h, { TagLayout: 'bands', TagGap: 'tight' });
  // Only the import's settings POST is held, then refused.
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const ajax = h.window.ApiClient.ajax;
  let failNext = true;
  h.window.ApiClient.ajax = async (request) => {
    if (request.type === 'POST' && new URL(request.url).pathname.endsWith('/settings-document') && failNext) {
      failNext = false;
      await gate;
      throw { status: 500 };
    }
    return ajax(request);
  };
  h.click(h.action('apply'));
  await h.settle(6);
  assert.equal(h.dialog(), null, 'the dialog does not wait for the server');
  await chooseLayout(h, 'minimal');
  release();
  await h.settle(20);
  assert.equal(h.server.settings.TagLayout, 'minimal', 'the newer edit is saved');
  assert.equal(h.JE.currentSettings.tagLayout, 'minimal', 'and kept: the rollback does not take it back');
  assert.equal(h.$('input[name="jeTagLayout"]:checked').value, 'minimal');
  assert.equal(h.JE.currentSettings.tagGap, gapBefore, 'a field only the import changed is rolled back');
  assert.notEqual(h.server.settings.TagGap, 'tight');
  // The hub announces after 30 ms (a fresh text each time).
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.equal(h.$('#jeMthLive').textContent, 'tag_portable_apply_failed', 'the failure is said on the panel');

  // The next unrelated edit saves the layout the panel shows.
  h.JE.currentSettings.tagScale = 'larger';
  await h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
  await h.settle(8);
  assert.equal(h.server.settings.TagLayout, 'minimal');
  assert.equal(h.server.settings.TagScale, 'larger');
});

// ── A failed preset deletion (astra R5-6) ─────────────────────────────

/** Poll until `predicate` holds, for up to five seconds (the suite runs under load). */
async function waitFor(predicate) {
  for (const end = Date.now() + 5000; Date.now() < end && !predicate();) await new Promise(resolve => setTimeout(resolve, 10));
}

/**
 * Track every request from now on. The returned function resolves once all of
 * them answered and the hub's 30 ms announcement timer armed after them has
 * fired: a timer armed later fires after it, however busy the machine is.
 */
function trackRequests(h) {
  const pending = new Set();
  const ajax = h.window.ApiClient.ajax;
  h.window.ApiClient.ajax = (request) => {
    const answer = Promise.resolve().then(() => ajax(request));
    pending.add(answer);
    answer.then(() => pending.delete(answer), () => pending.delete(answer));
    return answer;
  };
  return async () => {
    do {
      await Promise.allSettled([...pending]);
      await h.settle(6);
    } while (pending.size);
    await new Promise(resolve => setTimeout(resolve, 40));
    await h.settle(2);
  };
}

test('a preset whose deletion fails stays listed, is never announced as deleted, and Retry deletes it', async t => {
  const h = setup(t, { mine: [{ id: 'p1', name: 'Keep', description: '', settings: { TagLayout: 'bands' } }] });
  await h.open();
  const ajax = h.window.ApiClient.ajax;
  let refuse = 500;
  h.window.ApiClient.ajax = async (request) => {
    if (request.type === 'DELETE' && refuse) throw { status: refuse };
    return ajax(request);
  };
  const settled = trackRequests(h);
  const announced = [];
  const live = h.$('#jeMthLive');
  new h.window.MutationObserver(() => { if (live.textContent) announced.push(live.textContent); }).observe(live, { childList: true, characterData: true, subtree: true });
  h.click(h.$('[data-tp-source="mine"] [data-tp="delete"]'));
  await settled();
  assert.deepEqual(h.server.mine.map(p => p.name), ['Keep']);
  assert.deepEqual(h.names('mine'), ['Keep'], 'the row stays');
  assert.deepEqual(announced, [], 'never announced as deleted');
  const error = h.$('[data-tp-error]');
  assert.equal(error?.hidden, false, 'a visible failure status');
  assert.equal(error.textContent.includes('tag_presets_delete_failed:Keep'), true);
  const retry = error.querySelector('[data-tp="delete-retry"]');
  assert.equal(h.document.activeElement, retry, 'focus on Retry');

  // A second failure keeps the same Retry focused.
  h.click(retry);
  await settled();
  assert.equal(h.document.activeElement, retry);
  assert.deepEqual(announced, []);

  refuse = 0;
  h.click(retry);
  await waitFor(() => announced.length > 0);
  await settled();
  assert.deepEqual(h.server.mine, []);
  assert.deepEqual(h.names('mine'), []);
  assert.equal(error.hidden, true);
  assert.deepEqual(announced, ['tag_presets_deleted:Keep']);
  assert.equal(h.document.activeElement, h.$('[data-tp="save-preset"]'));
});

test('a preset another device already deleted (404) is announced as deleted', async t => {
  const h = setup(t, { mine: [{ id: 'p1', name: 'Gone', description: '', settings: { TagLayout: 'bands' } }] });
  await h.open();
  const ajax = h.window.ApiClient.ajax;
  h.window.ApiClient.ajax = async (request) => {
    if (request.type === 'DELETE') { h.server.mine = []; throw { status: 404 }; }
    return ajax(request);
  };
  h.click(h.$('[data-tp-source="mine"] [data-tp="delete"]'));
  await waitFor(() => h.$('#jeMthLive').textContent);
  assert.deepEqual(h.names('mine'), []);
  assert.notEqual(h.$('[data-tp-error]')?.hidden, false, 'no failure status');
  assert.equal(h.$('#jeMthLive').textContent, 'tag_presets_deleted:Gone');
});

// ── Export Retry keeps focus in the dialog (opus R5 4) ────────────────

/** Export while the settings save fails: the not-saved status with Retry focused. */
async function exportUnsaved(h) {
  h.expectConsoleError(/Failed to save settings.json/);
  await h.open();
  h.flags.failSave = true;
  await chooseLayout(h, 'bands');
  h.click(h.$('[data-tp="export"]'));
  await h.settle(12);
  assert.equal(h.status(), 'tag_portable_export_unsaved');
  assert.equal(h.document.activeElement, h.action('retry'));
  h.flags.failSave = false;
}

test('export Retry keeps keyboard focus inside the dialog while it works and when the read fails; Escape closes only the dialog', async t => {
  const h = setup(t);
  await exportUnsaved(h);
  let reject;
  h.flags.exportGate = new Promise((resolve, no) => { reject = no; });
  const retry = h.action('retry');
  h.click(retry);
  await h.settle(8);
  assert.equal(h.status(), 'tag_portable_checking');
  assert.ok(h.dialog().contains(h.document.activeElement), 'focus stays in the dialog while the export loads');
  reject({ status: 500 });
  await h.settle(8);
  assert.equal(h.status(), 'tag_portable_export_failed');
  const active = h.document.activeElement;
  assert.ok(h.dialog().contains(active), 'and after the read failed');
  h.key(active, 'Escape');
  await h.settle();
  assert.equal(h.dialog(), null, 'Escape closes the dialog');
  assert.ok(h.$('#jellyfin-enhanced-panel'), 'and not the settings panel');
});

test('export Retry while the save is still on its way keeps focus on Retry; another not-saved answer keeps it there', async t => {
  const h = setup(t);
  await exportUnsaved(h);
  let release;
  h.flags.saveGate = new Promise(resolve => { release = resolve; });
  h.flags.failSave = true;
  const retry = h.action('retry');
  h.click(retry);
  await h.settle(8);
  assert.equal(h.document.activeElement, retry, 'focus stays on Retry while the save is held');
  h.flags.saveGate = null;
  release();
  await h.settle(12);
  assert.equal(h.status(), 'tag_portable_export_unsaved');
  assert.equal(h.document.activeElement, h.action('retry'));
  h.flags.failSave = false;
  h.click(h.action('retry'));
  await h.settle(12);
  assert.equal(h.document.activeElement, h.action('download'), 'Download takes focus once exported');
});

// ── No "Loading" beside an error, and Retry, on every failure (opus R5 7) ──

/** The dialog's loading line is shown (by its text, not only its hook). */
const loadingShown = (h) => Array.from(h.dialog().querySelectorAll('.je-pt-hint'))
  .some(el => el.textContent === 'hidden_content_admin_loading' && !el.closest('[hidden]'));

test('export whose read fails hides the loading line and offers Retry, which exports', async t => {
  const h = setup(t);
  await h.open();
  let reject;
  h.flags.exportGate = new Promise((resolve, no) => { reject = no; });
  h.click(h.$('[data-tp="export"]'));
  await h.settle(8);
  assert.equal(loadingShown(h), true, 'loading while the read is on its way');
  reject({ status: 500 });
  await h.settle(8);
  assert.equal(h.status(), 'tag_portable_export_failed');
  assert.equal(loadingShown(h), false, 'no "Loading" beside the error');
  assert.equal(h.document.activeElement, h.action('retry'), 'Retry in the same dialog');
  h.flags.exportGate = null;
  h.click(h.action('retry'));
  await h.settle(12);
  assert.equal(JSON.parse(h.dialog().querySelector('textarea').value).settings.TagLayout, 'corners');
});

test('a preset whose preview fails hides the loading line and offers Retry, which previews', async t => {
  let refuse = true;
  const h = setup(t, { preview: (doc) => (refuse ? { error: 'settings' } : { kind: doc.kind, v: 1, name: doc.name, imported: doc.settings, changes: [{ field: 'AwardsTagsEnabled', from: false, to: true }], skipped: [] }) });
  await h.open();
  h.click(h.$('[data-tp-source="builtIn"] [data-tp="apply"]'));
  await h.settle(12);
  assert.equal(h.status(), 'tag_portable_error_settings');
  assert.equal(loadingShown(h), false, 'no "Loading" beside the error');
  assert.equal(h.document.activeElement, h.action('retry'));
  refuse = false;
  h.click(h.action('retry'));
  await h.settle(12);
  assert.deepEqual(fieldsListed(h), ['Awards Tags Enabled']);
  assert.ok(h.action('apply'));
});

// ── Focus sweep: the presets list and the Undo bar ────────────────────

test('the presets list redrawn when a preset saved from a closed dialog arrives keeps keyboard focus on the same preset\'s button', async t => {
  const h = setup(t, { mine: [{ id: 'p1', name: 'Keep', description: '', settings: { TagLayout: 'bands' } }] });
  await h.open();
  const ajax = h.window.ApiClient.ajax;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  h.window.ApiClient.ajax = async (request) => {
    if (request.type === 'POST' && new URL(request.url).pathname.endsWith('/media-tags/presets')) await gate;
    return ajax(request);
  };
  h.click(h.$('[data-tp="import-preset"]'));
  h.paste(JSON.stringify({ v: 1, kind: 'je-media-tags-preset', name: 'Shared', settings: { TagScale: 'larger' } }));
  h.click(h.action('next'));
  await h.settle(4);
  // Closed while the preset is on its way; the keyboard user moves on to another preset.
  h.dialog().querySelector('[data-pt-close]').click();
  // Found by its name, not a hook the redraw adds.
  const share = () => Array.from(h.document.querySelectorAll('[data-tp-source="mine"] .je-mth-tp-item'))
    .find(li => li.querySelector('.je-mth-tp-name').textContent === 'Keep').querySelector('[data-tp="share"]');
  const button = share();
  button.focus();
  release();
  await h.settle(10);
  assert.deepEqual(h.names('mine'), ['Keep', 'Shared']);
  assert.equal(button.isConnected, false, 'the list was redrawn');
  assert.equal(h.document.activeElement, share(), 'focus on the same preset\'s Share');
});

test('Undo used with the keyboard hands focus to Import', async t => {
  const h = setup(t);
  await h.open();
  await importAndApply(h, { TagLayout: 'bands' });
  if (!h.$('#jeMediaTagsHub')) await h.open();
  await h.settle(4);
  await new Promise(resolve => setTimeout(resolve, 20));
  const undo = h.$('[data-tp-undo] [data-tp="undo"]');
  assert.ok(undo, 'Undo is offered');
  undo.focus();
  undo.click();
  assert.equal(h.document.activeElement, h.$('[data-tp="import"]'), 'not dropped to the page');
  await h.settle(12);
  assert.equal(h.server.settings.TagLayout, 'corners');
});

// ── A failed rule or lock save and a queued settings save (astra R6-1) ──

/** Hold the next settings POST until the returned release is called, then refuse it. */
function refuseNextSave(h) {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const ajax = h.window.ApiClient.ajax;
  let failNext = true;
  h.window.ApiClient.ajax = async (request) => {
    if (request.type === 'POST' && new URL(request.url).pathname.endsWith('/settings-document') && failNext) {
      failNext = false;
      await gate;
      throw { status: 500 };
    }
    return ajax(request);
  };
  return () => release();
}

test('a failed rule save is rolled back before a layout save queued behind it reads the settings', async t => {
  const rule = { id: 'movie', enabled: true, when: [{ field: 'type', value: 'Movie' }], layout: 'caption', density: 'compact' };
  const h = setup(t, { stored: { TagLookRules: [rule] } });
  await h.open();
  const toasts = [];
  h.JE.toast = message => toasts.push(message);
  h.click(h.$('#jeMthTab-rules'));
  await h.settle(8);
  const release = refuseNextSave(h);
  h.click(h.$('.je-tag-looks-pill'));
  await h.settle(6);
  h.click(h.$('#jeMthTab-layout'));
  await chooseLayout(h, 'minimal');
  release();
  await h.settle(24);
  assert.equal(h.server.settings.TagLayout, 'minimal', 'the layout is saved');
  assert.equal(h.server.settings.TagLookRules[0].enabled, true, 'without the refused rule change');
  assert.equal(h.JE.currentSettings.tagLookRules[0].enabled, true);
  assert.ok(toasts.includes('tag_looks_save_failed_toast'), 'the failure is said');
  h.click(h.$('#jeMthTab-rules'));
  await h.settle(8);
  assert.equal(h.$('.je-tag-looks-pill').getAttribute('aria-pressed'), 'true', 'the rule shows on again');
  h.click(h.$('#closeSettingsPanel'));
  await h.open();
  assert.equal(h.JE.currentSettings.tagLookRules[0].enabled, true, 'and is on after the panel reopens');
});

test('a failed personal lock save is rolled back before a layout save queued behind it reads the settings', async t => {
  const h = setup(t);
  await h.open();
  const release = refuseNextSave(h);
  const locked = h.JE.core.tagLook.lockItem('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', { layout: 'bands', density: 'full' });
  await h.settle(4);
  await chooseLayout(h, 'minimal');
  release();
  assert.equal(await locked, false);
  await h.settle(12);
  assert.equal(h.server.settings.TagLayout, 'minimal', 'the layout is saved');
  assert.equal(h.server.settings.TagLayoutLocks ?? null, null, 'without the refused lock');
  assert.equal(h.JE.core.tagLook.read().locks.size, 0);
});

// ── A queued language-priority save and a server switch (astra R6-2) ──

test('a language-priority save queued behind a held save posts nothing once the session moved to another server with the same user id', async t => {
  const h = setup(t, { stored: { LanguageTagsEnabled: true } });
  await h.open();
  // Stale failures are discarded by the transport before they can affect the incoming account.
  const release = refuseNextSave(h);
  const attempted = [];
  const held = h.window.ApiClient.ajax;
  h.window.ApiClient.ajax = (request) => {
    if (request.type === 'POST' && new URL(request.url).pathname.endsWith('/settings-document')) attempted.push(JSON.parse(request.data).Settings.TagLayout);
    return held(request);
  };
  await chooseLayout(h, 'bands');
  h.click(h.$('#jeMthTab-groups'));
  const strict = h.$('[data-language-priority-strict]');
  assert.ok(strict);
  strict.value = 'true';
  strict.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  await h.settle(4);
  const posts = () => h.requests.filter(r => r.type === 'POST' && r.path.endsWith('/settings-document'));
  assert.deepEqual(attempted, ['bands'], 'the priority save waits behind the held one');
  h.switchUser('user-a', { TagLayoutSettingsVersion: 1, TagLayout: 'minimal', LanguageTagsEnabled: true }, { server: 'server-b', closePanel: true });
  await h.open();
  release();
  await h.settle(24);
  assert.deepEqual(attempted, ['bands'], 'the queued save never starts');
  assert.deepEqual(posts().filter(r => r.server === 'server-b'), [], 'nothing is posted to server B');
  const destination = h.account('user-a', 'server-b');
  assert.equal(destination.settings.TagLayout, 'minimal');
  assert.equal(destination.settings.LanguageTagsPriorityStrict ?? null, null);
  assert.equal(h.JE.currentSettings.tagLayout, 'minimal');
});
