import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred, englishT } from '../helpers/harness.mjs';
import { liveFixture } from '../helpers/live.mjs';
import { manifestModules, rawGroups, resolveGroups } from '../helpers/eval-reads.mjs';
import { TAB_MODULES, bootLoader, defines } from '../helpers/loader-harness.mjs';
import { contractValue } from '../contracts/fixtures.mjs';

// The settings panel opens without its Media Tags section's code (component group "settings-media-tags", which
// brings every tag group): JE.showEnhancedPanel builds the panel with a placeholder section, asks the loader for the
// group once somebody goes for that section, and builds the hub into it when it arrives. These tests drive the real panel host (ui-panel.js),
// the real template and settings wiring, and the real hub modules; the loader is a stand-in whose ensure() loads the
// tag and hub modules into the page when the test lets it. An open with the code already loaded is the reference.

/** core modules the panel reads (in manifest order). */
const CORE = ['core/ui-kit.js', 'core/media-language.js', 'tags/rating-sources.js', 'enhanced/config.js', 'enhanced/icons.js', 'enhanced/helpers.js'];
/** What the "tags" group contributes that the hub reads. */
const TAGS = ['core/tag-renderer-base.js', 'core/tag-layout.js', 'core/tag-look.js', 'tags/tag-layout-styles.js'];
/** The "settings" group's modules this suite runs for real (the others' sections are stubbed below). */
const SHELL = ['ui-release-notes.js', 'ui-panel-template.js', 'ui-panel-settings.js'];
/** The "settings-media-tags" group. */
const HUB = ['ui-panel-tag-editor.js', 'ui-panel-tag-looks.js', 'ui-panel-tag-preview.js', 'ui-panel-tag-portable.js', 'ui-panel-media-tags.js'];
/** Tag start-up and redraw entry points the switches call: recorded, so both opens can be compared. */
const SPIES = ['initializeQualityTags', 'initializeGenreTags', 'initializeLanguageTags', 'initializeRatingTags', 'initializeAgeRatingTags', 'initializeLogoTags',
  'initializeStatusTags', 'initializeAwardsTags', 'initializeCustomTags', 'initializePeopleTags', 'initializeTagStyles', 'reinitializeQualityTags',
  'reinitializeRatingTags', 'reinitializeStatusTags', 'reinitializeTagLayout', 'reinitializeLogoTags'];

const KIDS = '22222222222222222222222222222222';

/**
 * A page with the real panel: core, then the panel shell, then ui-panel.js. With `loaded`, the tag and hub modules
 * run before the panel (an open with everything loaded); without it, JE.loader.ensure loads them when `gate` resolves.
 * @param {import('node:test').TestContext} t
 * `tagsLoaded`: the tags' own code came with the page, as it does for anyone with a poster tag on.
 * With `settingsReply` (a deferred), the panel's settings refresh answers with what it resolves to.
 * @param {{loaded?: boolean, stored?: object, phone?: boolean, loader?: boolean, settingsReply?: {promise: Promise<object|null>}, live?: object}} [options]
 */
function setup(t, { loaded = false, stored = {}, phone = false, loader = true, settingsReply = null, tagsLoaded = true, live = null } = {}) {
  const writes = [], toasts = [], calls = [], asked = [], ahead = [];
  const gate = deferred();
  const media = { matches: phone, addEventListener() {}, removeEventListener() {} };
  const h = createHarness({
    html: '<button id="opener">open</button>',
    JE: {
      pluginConfig: { HelpPanelAutocloseDelay: 60000, NativePosterTagsEnabled: true, TagStylesAllowUserPreset: true, Shortcuts: [] },
      userConfig: { settings: { tagLayoutSettingsVersion: 1, qualityTagsEnabled: true, ratingTagsEnabled: true, statusTagsEnabled: true, isAdmin: false, ...stored }, settingsRevision: 'loaded', shortcuts: { Shortcuts: [] } },
      currentSettings: {}, pluginVersion: '1.2.3',
      t: englishT, toast: message => toasts.push(String(message)), keyListener() {}, initializeShortcuts() {}, state: { activeShortcuts: { x: 1 } },
      themer: { getThemeVariables: () => ({ panelBg: '#000', secondaryBg: '#111', primaryAccent: '#0af', altAccent: '#222', blur: '0px', textColor: '#fff', logo: '' }) },
      fontSizePresets: [{ size: 1 }, { size: 1 }, { size: 1 }], fontFamilyPresets: [{ family: 'sans-serif' }], subtitlePresets: [], subtitleTextEffectPresets: [],
      decodeSubtitleColor: () => ({ swatch: '#ffffff', alphaValue: 255 }), getSubtitleTextShadow: () => 'none',
    },
    apiClient: {
      getUrl: (path, query) => `http://jellyfin.test/${String(path).replace(/^\//, '')}${query ? `?${new URLSearchParams(query)}` : ''}`,
      ajax: async request => {
        const url = new URL(request.url);
        if (request.type && request.type !== 'GET') {
          const body = typeof request.data === 'string' ? JSON.parse(request.data) : request.data ?? null;
          if (!url.pathname.endsWith('/settings-document')) {
            writes.push({ [`${request.type} ${url.pathname}`]: body });
            return null;
          }
          writes.push(body.Settings);
          return { Revision: `saved-${writes.length}` };
        }
        if (url.pathname.includes('/user-settings/')) return settingsReply ? settingsReply.promise : null;
        if (url.pathname.endsWith('/UserViews')) return { Items: [{ Id: KIDS, Name: 'Kids' }] };
        if (url.pathname.endsWith('/Genres')) return { Items: [{ Name: 'Drama' }] };
        if (url.pathname.endsWith('/Localization/Cultures')) return [{ TwoLetterISOLanguageName: 'fr', DisplayName: 'French' }];
        if (url.pathname.includes('/Items')) return { Items: [] };
        if (url.pathname.endsWith('/tag-styles')) return {};
        return null;
      },
    },
    globals: { matchMedia: () => media },
  });
  t.after(() => h.close());
  h.window.Element.prototype.getClientRects = function () { return [{ width: 1, height: 1 }]; };
  h.load('contracts/bootstrap.js');
  if (live) h.JE.live = live;
  for (const file of CORE) h.load(file);
  h.JE.toCamelCase = value => Object.fromEntries(Object.entries(value).map(([key, v]) => [key.charAt(0).toLowerCase() + key.slice(1), v]));
  h.JE.currentSettings = h.JE.loadSettings();
  h.JE.escapeHtml = h.JE.core.ui.escapeHtml;
  h.JE.core.dom ??= { afterNextPaint: callback => { h.window.setTimeout(callback, 20); } };
  let hubLoaded = false;
  const loadHub = () => {
    if (hubLoaded) return;
    hubLoaded = true;
    for (const file of TAGS) h.load(file);
    for (const file of HUB) h.load(`enhanced/settingspanel/${file}`);
  };
  if (loaded) {
    for (const file of TAGS) h.load(file);
    hubLoaded = true;
  }
  for (const file of SHELL) h.load(`enhanced/settingspanel/${file}`);
  if (loaded) for (const file of HUB) h.load(`enhanced/settingspanel/${file}`);
  const ui = h.JE.internals.enhancedUi;
  // Sections this suite does not exercise (they never touch Media Tags).
  for (const name of ['wireShortcutEditor', 'wireHiddenContentListeners', 'wireLanguageControls']) ui[name] = () => {};
  h.load('enhanced/settingspanel/ui-panel.js');
  if (loader) {
    // (Fetched ahead: nobody waits for it, and what the panel does with it once it has run is told apart from what it asks for.)
    h.JE.loader = { ensure: (ids, options) => {
      if (options?.prefetch) { ahead.push({ ids: [...ids], pace: options.pace }); return gate.promise.then(loadHub); }
      asked.push([...ids]); return gate.promise.then(loadHub);
    }, state: () => ({ settings: 'ready', ...(tagsLoaded ? { tags: 'ready' } : {}) }) };
  }
  const settle = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(resolve => h.window.setTimeout(resolve, 0)); };
  /** The browser has painted a few times: what the search waits for before the section is built, and between its steps. */
  const painted = async () => { await new Promise(resolve => h.window.setTimeout(resolve, 130)); await settle(2); };
  const $ = selector => h.document.querySelector(selector);
  /** Record the tag start-up and redraw calls the controls make (wrapping any real ones). */
  const spy = () => {
    for (const name of SPIES) {
      const real = h.JE[name];
      h.JE[name] = (...args) => { calls.push(name); return typeof real === 'function' ? real(...args) : undefined; };
    }
  };
  /** What came late has been put in, and it is quiet again. */
  const quiet = async () => { await settle(); await new Promise(resolve => h.window.setTimeout(resolve, 120)); };
  return {
    ...h, ui, writes, toasts, calls, asked, ahead, gate, settle, painted, quiet, $, spy, loadHub,
    panel: () => $('#jellyfin-enhanced-panel'),
    section: () => $('#jellyfin-enhanced-panel .je-pane[data-pane="media-tags"]'),
    navButton: () => $('.je-panel-nav-items [data-tab="media-tags"]'),
    /** Show the section with focus on its placeholder's heading. */
    focusPlaceholder() {
      this.navButton().click();
      const heading = this.section().querySelector('.je-pane-title');
      heading.tabIndex = -1;
      heading.focus();
    },
    async open() { await h.JE.showEnhancedPanel(); await settle(); },
    /** Point at Media Tags in the section list. */
    async want() { $('.je-panel-nav-items [data-tab="media-tags"]').dispatchEvent(new h.window.Event('pointerover', { bubbles: true })); await settle(); },
    async openAndWant() { await this.open(); await this.want(); },
    /** Let the Media Tags group "arrive" and the panel build it. */
    async arrive() { await painted(); gate.resolve(); await settle(); },
    async search(text) {
      const input = $('#jePanelSearch');
      input.value = text;
      input.dispatchEvent(new h.window.Event('input', { bubbles: true }));
      await settle(1);
    },
    results: () => Array.from(h.document.querySelectorAll('#jePanelSearchResults button'), b => b.firstChild.textContent),
  };
}

/**
 * Asserts two markup strings are equal, naming where they first differ (they are long).
 * @param {string} actual @param {string} expected @param {string} message
 */
function sameMarkup(actual, expected, message) {
  if (actual === expected) return;
  let at = 0;
  while (at < actual.length && actual[at] === expected[at]) at++;
  assert.fail(`${message}: first difference at ${at}\n  lazy:  ${JSON.stringify(actual.slice(Math.max(0, at - 160), at + 160))}\n  eager: ${JSON.stringify(expected.slice(Math.max(0, at - 160), at + 160))}`);
}

/** A control's address that both panels share: its id, else name and value, else its position among its kind. */
function addressOf(el, root) {
  if (el.id) return `#${el.id}`;
  if (el.name) return `[name="${el.name}"][value="${el.value}"]`;
  const tag = el.localName + (el.localName === 'input' ? `[type="${el.type}"]` : '');
  const key = el.dataset.qualityDisplayKey ? `[data-quality-display-key="${el.dataset.qualityDisplayKey}"]` : '';
  const same = Array.from(root.querySelectorAll(`${tag}${key}`));
  return `${tag}${key}@${same.indexOf(el)}`;
}

/** Finds a control by addressOf's address. */
function findControl(root, address) {
  const at = address.lastIndexOf('@');
  if (at > 0 && !address.startsWith('[')) return root.querySelectorAll(address.slice(0, at))[Number(address.slice(at + 1))] || null;
  return root.querySelector(address);
}

test('Media Tags is there as it was when the panel is opened again, and is built anew when its list of languages did not load', async t => {
  const h = setup(t, { loaded: true }), { ajax } = h.window.ApiClient;
  h.JE.live = liveFixture().live;
  const again = async () => { h.$('#closeSettingsPanel').click(); await h.settle(); await h.openAndWant(); return h.panel(); };
  const french = () => Array.from(h.$('#qualityTagsAudioLanguageSelect').options, option => option.value).some(value => /^fr/.test(value));
  await h.openAndWant();
  const first = h.panel();
  assert.equal(await again(), first);
  // A new panel, whose request for the languages fails.
  h.JE.currentSettings.autoPauseEnabled = !h.JE.currentSettings.autoPauseEnabled;
  h.window.ApiClient.ajax = async request => { if (request.url.endsWith('/Localization/Cultures')) throw new Error('offline'); return ajax(request); };
  const failed = await again();
  assert.notEqual(failed, first);
  assert.equal(french(), false);
  h.window.ApiClient.ajax = ajax;
  assert.notEqual(await again(), failed);
  assert.equal(french(), true);
});

// An <option> is plain text. An emoji in it has no font named for it as on the page (features/shared/icons.ts): the browser then loads the megabyte
// of rules for Chinese, Japanese and Korean fonts and three of those fonts, and the first section chosen on a phone comes half a second later.
// Of an icon font its word would stand there.
test('the phone\'s section list has the names of the sections alone, whichever icons are chosen', async t => {
  const names = {};
  for (const style of ['none', 'emoji', 'mui', 'lucide']) {
    const h = setup(t, { phone: true });
    Object.assign(h.JE.pluginConfig, { UseIcons: style !== 'none', IconStyle: style });
    await h.open();
    names[style] = Array.from(h.$('#jePanelSection').options, option => option.textContent);
  }
  assert.ok(names.none.includes('Media Tags'));
  for (const style of ['emoji', 'mui', 'lucide']) assert.deepEqual(names[style], names.none, style);
});

test('the panel opens at once with a Media Tags placeholder, asks for settings-media-tags when it is wanted, and builds the hub into that section', async t => {
  const h = setup(t);
  await h.open();
  assert.ok(h.panel(), 'the panel is open before the Media Tags code has arrived');
  h.$('.je-panel-nav-items [data-tab="ui"]').click();
  await h.settle();
  assert.deepEqual(h.asked, [], 'neither opening the panel nor another section needs it');
  await h.want();
  assert.deepEqual(h.asked, [['settings-media-tags']]);
  const section = h.section();
  assert.ok(section, 'the section is there, as a placeholder');
  assert.equal(section.getAttribute('aria-busy'), 'true');
  assert.equal(section.querySelector('[role="status"]').textContent, 'Loading Media Tags…');
  assert.equal(h.$('#jeMediaTagsHub'), null);
  const nav = h.navButton();
  assert.ok(nav, 'the section nav lists Media Tags');
  assert.match(nav.textContent, /Media Tags/);
  assert.ok(Array.from(h.$('#jePanelSection').options).some(option => option.value === 'media-tags' && /Media Tags/.test(option.textContent)), 'and the phone\'s section list');
  // The rest of the panel works meanwhile.
  const autoPause = h.$('#autoPauseToggle');
  autoPause.checked = !autoPause.checked;
  autoPause.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  await h.settle();
  assert.equal(h.writes.at(-1).autoPauseEnabled, autoPause.checked);
  // Choosing the section shows the placeholder.
  nav.click();
  assert.ok(section.classList.contains('active'));

  await h.arrive();
  assert.equal(h.section(), section, 'built into the same element the nav points at');
  assert.equal(h.navButton(), nav);
  assert.equal(section.hasAttribute('aria-busy'), false);
  assert.ok(section.querySelector('#jeMediaTagsHub [role="tablist"]'), 'the hub is there');
  assert.equal(section.querySelector('.je-pane-loading'), null);
  assert.ok(section.classList.contains('active'), 'still the section on screen');
  assert.ok(h.ui.mediaTagsHub, 'the hub is wired');
  assert.equal(h.asked.length, 1, 'asked for once');
});

test('once it arrives, the panel is the one an open with the code loaded builds, and every Media Tags control saves the same', async t => {
  const stored = { awardsTagsEnabled: true, genreTagsEnabled: false, lastOpenedTab: 'ui' };
  const eager = setup(t, { loaded: true, loader: false, stored });
  const lazy = setup(t, { stored });
  await eager.open();
  await lazy.openAndWant();
  assert.deepEqual(eager.asked, [], 'loaded already: nothing to ask for');
  assert.deepEqual(lazy.asked, [['settings-media-tags']]);
  await lazy.arrive();
  // Libraries, genres and the language list arrive; the preview draws.
  for (const h of [eager, lazy]) { await new Promise(resolve => h.window.setTimeout(resolve, 60)); await h.settle(); }
  const nav = h => Array.from(h.document.querySelectorAll('.je-panel-nav-items .tab-button'), b => b.outerHTML);
  assert.deepEqual(nav(lazy), nav(eager), 'the same section nav');
  // The section itself is the same to the character; around it, only the template's indentation differs (the hub's
  // markup starts with a line break and indent of its own, a whitespace text node between two sections).
  sameMarkup(lazy.section().outerHTML, eager.section().outerHTML, 'the same Media Tags section');
  const collapsed = h => h.panel().innerHTML.replace(/>\s+</g, '><');
  sameMarkup(collapsed(lazy), collapsed(eager), 'the same panel, element for element');
  assert.equal(lazy.document.activeElement.id, eager.document.activeElement.id);

  eager.spy();
  lazy.spy();
  const hubOf = h => h.$('#jeMediaTagsHub');
  // Every switch, choice and list the hub has, in document order (the editor redraws rows, so each is found again).
  const addresses = Array.from(hubOf(eager).querySelectorAll('input[type="checkbox"], input[type="radio"], select'))
    .map(el => addressOf(el, hubOf(eager)));
  assert.ok(addresses.length > 60, `the hub's controls (${addresses.length})`);
  for (const id of ['#qualityTagsToggle', '#genreTagsToggle', '#peopleTagsToggle', '#tagsHideOnHoverToggle', '#nativePosterTagsToggle', '#showLowQualitySourceTagToggle',
    '#seriesQualityAggregationSelect', '#qualityTagsAudioLanguageSelect', '[name="jeTagLayout"][value="bands"]', '[name="jeTagPreset"][value="glass"]', '#statusTagsJustAddedToggle']) {
    assert.ok(addresses.includes(id), `${id} is exercised`);
  }
  const act = async (h, address) => {
    const el = findControl(hubOf(h), address);
    if (!el || el.disabled) return 'missing';
    if (el.type === 'checkbox') el.checked = !el.checked;
    else if (el.type === 'radio') el.checked = true;
    else el.selectedIndex = (el.selectedIndex + 1) % Math.max(1, el.options.length);
    el.dispatchEvent(new h.window.Event('change', { bubbles: true }));
    await h.settle(2);
    return 'done';
  };
  for (const address of addresses) {
    assert.equal(await act(lazy, address), await act(eager, address), address);
  }
  // The buttons the moved wiring owns: the Quality order arrows and "Follow server settings".
  for (const selector of ['.je-cat-down', '.je-cat-up', '#qualityTagsFollowServer']) {
    for (const h of [eager, lazy]) {
      h.$(`#jeMediaTagsHub ${selector}:not([disabled])`)?.click();
      await h.settle(2);
    }
  }
  for (const h of [eager, lazy]) { await new Promise(resolve => h.window.setTimeout(resolve, 60)); await h.settle(); }
  assert.ok(eager.writes.length > 40, `saves made (${eager.writes.length})`);
  assert.deepEqual(lazy.writes, eager.writes, 'the same saves, in the same order');
  assert.deepEqual(lazy.toasts, eager.toasts, 'the same messages');
  assert.deepEqual(lazy.calls, eager.calls, 'the same tag start-ups and redraws');
  assert.equal(lazy.document.body.classList.contains('je-tags-hide-on-hover'), eager.document.body.classList.contains('je-tags-hide-on-hover'));
  sameMarkup(lazy.section().outerHTML, eager.section().outerHTML, 'the same Media Tags section afterwards');
  sameMarkup(collapsed(lazy), collapsed(eager), 'and the same panel afterwards');
});

/** What the section itself asks the server for once it is built. */
const HUB_READS = /UserViews|Genres|Localization\/Cultures|media-tags\/presets/;

test('the code of Media Tags is fetched while the open panel stands, so that a tap on a phone finds it; nothing is built and nothing more is asked for until then', async t => {
  for (const phone of [true, false]) {
    const h = setup(t, { stored: { lastOpenedTab: 'ui' }, phone });
    const reads = [], ajax = h.window.ApiClient.ajax;
    h.window.ApiClient.ajax = request => { reads.push(String(request.url)); return ajax(request); };
    await h.open();
    await new Promise(resolve => h.window.setTimeout(resolve, 60));
    assert.deepEqual(h.ahead, [{ ids: ['settings-media-tags'], pace: 'background' }], 'fetched ahead once, and run in idle time');
    assert.deepEqual(h.asked, [], 'nobody waits for it');
    await h.arrive();
    assert.equal(h.$('#jeMediaTagsHub'), null, 'the section is not built for somebody who does not go there');
    assert.equal(h.section().getAttribute('aria-busy'), 'true');
    assert.deepEqual(reads.filter(url => HUB_READS.test(url)), [], 'nor is anything asked for that it alone shows');
    // The finger comes down: everything is there, so the section is too, in the same step.
    h.navButton().dispatchEvent(new h.window.Event('pointerdown', { bubbles: true }));
    assert.ok(h.$('#jeMediaTagsHub [role="tablist"]'), 'built at once');
    assert.deepEqual(h.asked, [], 'without the loader');
    // The next opening has it already.
    h.$('#closeSettingsPanel').click();
    await h.open();
    await new Promise(resolve => h.window.setTimeout(resolve, 60));
    assert.equal(h.ahead.length, 1);
  }
});

test('nothing of the tags is fetched ahead for somebody with every poster tag off, who opens the settings for something else; going there loads it', async t => {
  const h = setup(t, { stored: { lastOpenedTab: 'ui', qualityTagsEnabled: false, ratingTagsEnabled: false, statusTagsEnabled: false }, tagsLoaded: false });
  await h.open();
  await new Promise(resolve => h.window.setTimeout(resolve, 60));
  assert.deepEqual([h.ahead, h.asked], [[], []]);
  // With the removal actions of Maintainerr or Reclaimerr the tags' own code comes with the page for everybody. (Ages on actors are no poster tag.)
  const removals = setup(t, { stored: { lastOpenedTab: 'ui', qualityTagsEnabled: false, ratingTagsEnabled: false, statusTagsEnabled: false, peopleTagsEnabled: true } });
  await removals.open();
  await new Promise(resolve => removals.window.setTimeout(resolve, 60));
  assert.deepEqual([removals.ahead, removals.asked], [[], []], 'nor where that code is there for another reason');
  await h.want();
  assert.deepEqual(h.asked, [['settings-media-tags']]);
  await h.arrive();
  assert.ok(h.$('#jeMediaTagsHub'));
});

test('the code of Media Tags is not fetched ahead where the user saves data, nor for a panel that is closed again at once', async t => {
  const saving = setup(t, { stored: { lastOpenedTab: 'ui' } });
  Object.defineProperty(saving.window.navigator, 'connection', { value: { saveData: true }, configurable: true });
  await saving.open();
  await new Promise(resolve => saving.window.setTimeout(resolve, 60));
  assert.deepEqual(saving.ahead, []);
  await saving.want();
  assert.deepEqual(saving.asked, [['settings-media-tags']]);

  const closed = setup(t, { stored: { lastOpenedTab: 'ui' } });
  const opening = closed.JE.showEnhancedPanel();
  closed.$('#closeSettingsPanel').click();
  await opening;
  await new Promise(resolve => closed.window.setTimeout(resolve, 60));
  assert.deepEqual(closed.ahead, []);
});

test('every way to Media Tags asks for its code, once', async t => {
  const event = (h, selector, type) => h.$(selector).dispatchEvent(new h.window.Event(type, { bubbles: true }));
  const ways = {
    'pressing it in the list': h => event(h, '.je-panel-nav-items [data-tab="media-tags"]', 'pointerdown'),
    'reaching it with the keyboard': h => h.$('.je-panel-nav-items [data-tab="media-tags"]').focus(),
    'choosing it': h => h.$('.je-panel-nav-items [data-tab="media-tags"]').click(),
    'pointing at it in the list': h => event(h, '.je-panel-nav-items [data-tab="media-tags"]', 'pointerover'),
    'the search, which finds its controls': h => h.$('#jePanelSearch').focus(),
    'the phone\'s section list': h => { const list = h.$('#jePanelSection'); list.value = 'media-tags'; list.dispatchEvent(new h.window.Event('change', { bubbles: true })); },
  };
  for (const [name, go] of Object.entries(ways)) {
    const h = setup(t, { stored: { lastOpenedTab: 'ui' } });
    await h.open();
    assert.deepEqual(h.asked, [], name);
    go(h);
    go(h);
    await h.painted();
    assert.deepEqual(h.asked, [['settings-media-tags']], name);
    await h.arrive();
    await h.painted();
    assert.ok(h.$('#jeMediaTagsHub'), name);
  }
});

test('a panel that opens on Media Tags is open at once and asks for it; on a phone it opens on the section list and asks for nothing', async t => {
  const reply = deferred();
  const wide = setup(t, { stored: { lastOpenedTab: 'media-tags' }, settingsReply: reply });
  const opening = wide.JE.showEnhancedPanel();
  assert.ok(wide.section().classList.contains('active'), 'on Media Tags, before anything has answered');
  assert.ok(wide.$('.je-pane-loading'));
  assert.deepEqual(wide.asked, [['settings-media-tags']], 'alongside the settings refresh');
  await wide.arrive();
  assert.ok(wide.$('#jeMediaTagsHub'));
  reply.resolve(null);
  await opening;
  await wide.settle();
  assert.equal(wide.asked.length, 1);
  // Loaded by now: the next opening shows the hub itself, never the placeholder.
  wide.$('#closeSettingsPanel').click();
  const again = wide.JE.showEnhancedPanel();
  assert.ok(wide.$('#jeMediaTagsHub'));
  await again;

  const phone = setup(t, { stored: { lastOpenedTab: 'media-tags' }, phone: true });
  await phone.open();
  assert.ok(phone.panel(), 'a phone starts on the section list');
  assert.ok(phone.$('.je-pane-loading'));
  assert.deepEqual(phone.asked, []);
});

test('settings another device left on another section open that one, and Media Tags arrives there as well', async t => {
  const moved = deferred();
  const h = setup(t, { stored: { lastOpenedTab: 'media-tags' }, settingsReply: moved });
  const opening = h.JE.showEnhancedPanel();
  await h.settle();
  moved.resolve(contractValue('RevisionedSettingsResponse', { Revision: 'moved', Settings: { IsAdmin: false, TagLayoutSettingsVersion: 1, QualityTagsEnabled: true, RatingTagsEnabled: true, StatusTagsEnabled: true, LastOpenedTab: 'ui' } }));
  await opening;
  await h.settle();
  assert.equal(h.JE.currentSettings.lastOpenedTab, 'ui');
  await h.arrive();
  assert.ok(h.$('#jeMediaTagsHub'));
  assert.equal(h.document.querySelectorAll('#jeMediaTagsHub').length, 1);
});

test('closing the panel before the section arrives builds nothing; the next open finds it loaded', async t => {
  const h = setup(t);
  await h.openAndWant();
  h.$('#closeSettingsPanel').click();
  assert.equal(h.panel(), null);
  await h.arrive();
  assert.equal(h.panel(), null, 'not reopened');
  assert.equal(h.ui.mediaTagsHub ?? null, null, 'no hub wired into a closed panel');
  assert.equal(h.ui.tagGroupEditor ?? null, null, 'nor its group editor');
  assert.equal(h.document.querySelector('#jeMediaTagsHub'), null);
  await h.open();
  assert.equal(h.$('#jeMediaTagsHub'), null, 'opening does not build what is not looked at');
  h.navButton().click();
  assert.ok(h.$('#jeMediaTagsHub'), 'built at once');
  assert.equal(h.$('.je-pane-loading'), null);
  assert.equal(h.asked.length, 1, 'not asked for again');
});

test('the section is not built for another user, or into a panel that was closed and opened again', async t => {
  const h = setup(t);
  await h.openAndWant();
  h.window.ApiClient.getCurrentUserId = () => 'user-b';
  await h.arrive();
  assert.ok(h.$('.je-pane-loading'), 'the other user\'s panel keeps its placeholder');
  assert.equal(h.$('#jeMediaTagsHub'), null);
  assert.deepEqual(h.writes, []);

  // Close and open again while the code is still on its way: only the panel on screen gets the section, once.
  const again = setup(t);
  await again.openAndWant();
  await again.JE.showEnhancedPanel(); // the toggle closes it
  assert.equal(again.panel(), null);
  await again.openAndWant();
  assert.deepEqual(again.asked, [['settings-media-tags'], ['settings-media-tags']]);
  await again.arrive();
  assert.equal(again.document.querySelectorAll('#jeMediaTagsHub').length, 1);
  assert.ok(again.ui.mediaTagsHub);
});

test('a search typed before the section arrives runs again when it does', async t => {
  const h = setup(t);
  await h.open();
  await h.search('density');
  assert.equal(h.navButton().style.display, 'none', 'the placeholder does not match');
  assert.deepEqual(h.results(), []);
  const typed = h.$('#jePanelSearch');
  typed.focus();
  await h.arrive();
  await h.painted();
  assert.equal(h.navButton().style.display, '', 'Media Tags matches now');
  assert.ok(h.results().some(label => label.startsWith('Label density')), `results: ${h.results().join(', ')}`);
  assert.equal(h.document.activeElement, typed, 'typing goes on where it was');
});

test('going to the search box and typing in it shows at once; Media Tags is built after that, and its hits join', async t => {
  const h = setup(t, { loaded: true });
  h.ui.wireLanguageControls = ctx => {
    ctx.registerSearch({ pane: 'ui', search: () => [{ label: 'One', path: 'UI Settings', run() {} }] });
  };
  await h.open();
  const box = h.$('#jePanelSearch');
  box.dispatchEvent(new h.window.Event('pointerdown', { bubbles: true }));
  box.focus();
  box.value = 'density';
  box.dispatchEvent(new h.window.Event('input', { bubbles: true }));
  assert.equal(h.$('#jeMediaTagsHub'), null, 'the press and the letter do not wait for it');
  assert.deepEqual(h.results(), ['One']);
  await h.painted();
  assert.ok(h.$('#jeMediaTagsHub'));
  assert.equal(h.results()[0], 'One');
  assert.ok(h.results().some(label => label.startsWith('Label density')), `results: ${h.results().join(', ')}`);
  assert.equal(h.document.activeElement, box);
});

/** From now on the panel waits for paints that the test makes: `next()` is one. */
function paints(h) {
  const waiting = [];
  h.JE.core.dom = { ...h.JE.core.dom, afterNextPaint: callback => { waiting.push(callback); } };
  return { waiting, next: () => { waiting.shift()?.(); } };
}

test('for the search Media Tags is built a step at a time, a paint before each; whoever goes to it meanwhile has it whole at once', async t => {
  const h = setup(t, { loaded: true });
  await h.open();
  const { waiting, next } = paints(h);
  await h.search('density');
  let steps = 0;
  for (; waiting.length; steps++) {
    assert.equal(waiting.length, 1);
    assert.equal(h.ui.mediaTagsHub ?? null, null, `not whole after ${steps} steps`);
    next();
  }
  assert.ok(steps >= 4, `${steps} steps`);
  assert.ok(h.ui.mediaTagsHub);
  assert.ok(h.results().some(label => label.startsWith('Label density')), `results: ${h.results().join(', ')}`);

  const again = setup(t, { loaded: true });
  await again.open();
  const paint = paints(again);
  await again.search('density');
  paint.next();
  paint.next();
  assert.ok(again.$('#jeMediaTagsHub'));
  assert.equal(again.ui.mediaTagsHub ?? null, null);
  again.window.ApiClient.getUrl = path => `http://another-address${path}`; // Jellyfin found the server elsewhere.
  again.navButton().click();
  const { mediaTagsHub } = again.ui;
  assert.ok(mediaTagsHub, 'whole when it is shown');
  while (paint.waiting.length) paint.next();
  assert.equal(again.ui.mediaTagsHub, mediaTagsHub, 'and not wired twice');
});

test('with Media Tags half built, a change from elsewhere builds the panel anew, and one that was closed is not shown again', async t => {
  const { live, change } = liveFixture(), h = setup(t, { loaded: true, live });
  await h.open();
  const { waiting, next } = paints(h);
  const halfBuilt = () => {
    while (waiting.length) next();
    h.$('#jePanelSearch').dispatchEvent(new h.window.Event('pointerdown', { bubbles: true }));
    next();
    next();
    assert.ok(h.$('#jeMediaTagsHub'));
    assert.equal(h.ui.mediaTagsHub ?? null, null);
    return h.panel();
  };
  const first = halfBuilt();
  change({ config: ['TagCacheServerMode'] });
  await h.settle();
  assert.notEqual(h.panel(), first);
  const second = halfBuilt();
  h.$('#closeSettingsPanel').click();
  while (waiting.length) next();
  assert.equal(h.ui.mediaTagsHub ?? null, null, 'nothing goes on in a closed panel');
  await h.open();
  assert.notEqual(h.panel(), second);
  h.navButton().click();
  assert.ok(h.ui.mediaTagsHub);
});

test('a search result keeps keyboard focus when the section arrives and its matches join the list', async t => {
  const h = setup(t);
  // Another section that lists three controls for any search (registered before the hub's, as every other section is).
  h.ui.wireLanguageControls = ctx => {
    ctx.registerSearch({ pane: 'ui', search: () => ['One', 'Two', 'Three'].map(label => ({ label, path: 'UI Settings', run() {} })) });
  };
  await h.open();
  await h.search('density');
  assert.deepEqual(h.results(), ['One', 'Two', 'Three']);
  const typed = h.$('#jePanelSearch');
  typed.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  h.document.activeElement.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  assert.equal(h.document.activeElement.firstChild.textContent, 'Two', 'the second result has focus');
  await h.arrive();
  await h.painted();
  assert.ok(h.results().length > 3 && h.results().slice(0, 3).join() === 'One,Two,Three', `results: ${h.results().join(', ')}`);
  assert.ok(h.results().some(label => label.startsWith('Label density')));
  assert.equal(h.document.activeElement.firstChild.textContent, 'Two', 'still the second result, so Enter runs the one chosen');
});

test('the search finds what stands in a list that is loaded late: a language by its name, a playlist by its own', async t => {
  const h = setup(t), { ajax } = h.window.ApiClient, asked = [], playlists = deferred();
  h.JE.pluginConfig.RandomButtonEnabled = true;
  h.load('enhanced/settingspanel/ui-panel-language.js');
  h.window.ApiClient.ajax = async request => {
    asked.push(request.url);
    if (request.url.endsWith('/JellyfinEnhanced/locales')) return ['de', 'fr'];
    if (request.url.includes('Playlist')) { await playlists.promise; return { Items: [{ Id: KIDS, Name: 'Rainy evenings', Type: 'Playlist' }] }; }
    return ajax(request);
  };
  const matches = () => [...h.document.querySelectorAll('.je-panel-nav-items [data-tab]')].filter(item => item.style.display !== 'none').map(item => item.dataset.tab);
  await h.open();
  assert.deepEqual(asked.filter(url => /locales|Cultures|Playlist/.test(url)), [], 'opening the panel asks for none of them');
  h.$('#jePanelSearch').focus();
  await h.search('french');
  await h.quiet();
  assert.deepEqual(matches(), ['language']);
  await h.search('rainy');
  assert.deepEqual(matches(), []);
  h.$('#jePanelSearch').blur(); // The key that puts a phone's keyboard away.
  playlists.resolve();
  await h.quiet();
  assert.deepEqual(matches(), ['random-button'], 'found under the letters that stand there already');
  assert.equal(asked.filter(url => url.endsWith('/locales')).length, 1, 'asked for once');
});

test('a list of Media Tags that arrives while somebody types is searched for the letters that stand there', async t => {
  const h = setup(t, { loaded: true }), { ajax } = h.window.ApiClient, cultures = deferred();
  h.window.ApiClient.ajax = async request => { if (request.url.endsWith('/Localization/Cultures')) await cultures.promise; return ajax(request); };
  await h.open();
  h.$('#jePanelSearch').focus();
  await h.search('frenc');
  await h.painted();
  assert.ok(h.$('#jeMediaTagsHub'));
  assert.equal(h.navButton().style.display, 'none', 'its languages are not there yet');
  cultures.resolve();
  await h.quiet();
  assert.equal(h.navButton().style.display, '');
  await h.search('frenchman');
  assert.equal(h.navButton().style.display, 'none');
});

test('every list and field of the panel has a name that a screen reader can say', async t => {
  const h = setup(t, { loaded: true });
  await h.open();
  const nameOf = el => (el.getAttribute('aria-label') || textOf(el, el.getAttribute('aria-labelledby')) || [...el.labels].map(label => label.textContent).join(' ') || el.title).trim();
  const textOf = (el, id) => id && el.ownerDocument.getElementById(id)?.textContent;
  const fields = [...h.panel().querySelectorAll('select, textarea, input:not([type="hidden"])')];
  assert.ok(fields.length > 30, `${fields.length} fields`);
  assert.deepEqual(fields.filter(el => !nameOf(el)).map(el => el.id || el.outerHTML.slice(0, 120)), []);
});

test('when the section fails to load it says so, and "Try again" asks the loader again and builds it', async t => {
  const h = setup(t, { stored: { lastOpenedTab: 'ui' } });
  const failed = deferred();
  // Nothing of the group arrived: the loader forgets it, so asking again requests it again.
  h.JE.loader = { ensure: ids => { h.asked.push([...ids]); return h.asked.length === 1 ? failed.promise : h.gate.promise.then(h.loadHub); }, state: () => ({}) };
  await h.open();
  h.focusPlaceholder();
  const section = h.section();
  assert.ok(section.contains(h.document.activeElement), 'focus is on the placeholder');
  failed.resolve();
  await h.settle();
  assert.equal(section.hasAttribute('aria-busy'), false, 'no longer busy');
  assert.equal(section.querySelector('[role="status"]').textContent, 'Media Tags could not be loaded.');
  const retry = section.querySelector('.je-pane-loading-retry');
  assert.ok(retry, 'a Try again button');
  assert.equal(retry.textContent, 'Try again');
  assert.equal(h.document.activeElement, retry, 'focus moves to it');
  assert.equal(h.$('#jeMediaTagsHub'), null);

  retry.click();
  assert.equal(h.asked.length, 2, 'asked again');
  assert.equal(section.getAttribute('aria-busy'), 'true');
  assert.equal(section.querySelector('[role="status"]').textContent, 'Loading Media Tags…');
  assert.equal(section.querySelector('.je-pane-loading-retry'), null);
  assert.ok(section.contains(h.document.activeElement), 'focus stays in the section');
  await h.arrive();
  assert.equal(h.section(), section);
  assert.ok(section.querySelector('#jeMediaTagsHub [role="tablist"]'), 'the hub is built');
  assert.equal(section.hasAttribute('aria-busy'), false);
  assert.equal(section.querySelector('.je-pane-loading, .je-pane-loading-retry'), null);
  assert.ok(h.ui.mediaTagsHub, 'and wired');
  assert.equal(h.document.activeElement, h.$('#jeMediaTagsHub [role="tab"][aria-selected="true"]'));
});

test('when part of the section\'s code ran (the loader counts it as loaded) it says only a reload helps', async t => {
  const h = setup(t);
  h.JE.loader = { ensure: ids => { h.asked.push([...ids]); return Promise.resolve(); }, state: () => ({ 'settings-media-tags': 'ready' }) };
  await h.openAndWant();
  const section = h.section();
  assert.equal(section.hasAttribute('aria-busy'), false);
  assert.equal(section.querySelector('[role="status"]').textContent, 'Media Tags could not be loaded. Reload the page to try again.');
  assert.equal(section.querySelector('.je-pane-loading-retry'), null, 'no button that could not help');
  assert.equal(h.$('#jeMediaTagsHub'), null);
  assert.equal(h.ui.mediaTagsHub ?? null, null);
});

test('when the hub\'s code ran but a tag module it reads did not (the build throws) it says a reload helps, not "Loading"', async t => {
  const h = setup(t);
  // The tag groups and the hub came file by file as one set and core/tag-layout.js failed: the loader counts every
  // group of the set as loaded, so the hub's builder exists and throws on its first read of JE.core.tagLayout.
  h.JE.loader = {
    ensure: ids => {
      h.asked.push([...ids]);
      for (const file of TAGS.filter(file => file !== 'core/tag-layout.js')) h.load(file);
      for (const file of HUB) h.load(`enhanced/settingspanel/${file}`);
      return Promise.resolve();
    },
    state: () => ({ tags: 'ready', 'settings-media-tags': 'ready' }),
  };
  h.expectConsoleError(/Could not build the Media Tags settings/);
  await h.openAndWant();
  assert.equal(typeof h.ui.buildMediaTagsHubHtml, 'function', 'the hub\'s code ran');
  assert.equal(h.JE.core.tagLayout, undefined);
  const section = h.section();
  assert.equal(section.hasAttribute('aria-busy'), false, 'no longer busy');
  assert.equal(section.querySelector('[role="status"]').textContent, 'Media Tags could not be loaded. Reload the page to try again.');
  assert.equal(section.querySelector('.je-pane-loading-retry'), null);
  assert.equal(h.$('#jeMediaTagsHub'), null);
  assert.equal(h.ui.mediaTagsHub ?? null, null, 'nothing wired');
  assert.ok(h.$('#jellyfin-enhanced-panel .je-pane[data-pane="shortcuts"]'), 'the rest of the panel stays');
});

test('focus on the placeholder moves to the hub\'s selected tab when it arrives', async t => {
  const h = setup(t, { stored: { lastOpenedTab: 'ui' } });
  await h.open();
  h.focusPlaceholder();
  assert.ok(h.section().contains(h.document.activeElement), 'focus is on the placeholder\'s heading');
  await h.arrive();
  const selected = h.$('#jeMediaTagsHub [role="tab"][aria-selected="true"]');
  assert.equal(h.document.activeElement, selected);
});

test('without the component-group loader (the panel modules loaded directly) the panel builds the hub as it always has', async t => {
  const h = setup(t, { loader: false, loaded: true });
  await h.open();
  assert.ok(h.$('#jeMediaTagsHub'));
  assert.equal(h.$('.je-pane-loading'), null);
  assert.ok(h.ui.mediaTagsHub);
});

test('real groups: the panel\'s stand-in fetches only the shell; the Media Tags group brings the tag groups; the admin page loads both', async t => {
  const manifest = manifestModules();
  const groups = rawGroups();
  const resolved = new Map(resolveGroups(manifest, groups).map(group => [group.id, group.scripts]));
  assert.deepEqual(resolved.get('settings-media-tags'), HUB.map(file => `enhanced/settingspanel/${file}`));
  assert.ok(!resolved.get('settings').some(path => /tag/.test(path)), 'no tag module in the shell');
  assert.deepEqual(groups.find(group => group.id === 'settings').after, ['subtitles'], 'the shell needs the subtitle looks, which it shows, and no tag group');

  // A stock user (no tag type on), Hidden Content on as a Home tab: the panel opens with the shell, the subtitle looks it
  // shows and the Hidden Content page only (its "Manage hidden content" asks the page whether it can show itself), in one request.
  const boot = bootLoader(t, { manifest, groups, real: TAB_MODULES, publicConfig: { HiddenContentEnabled: true, HiddenContentUseNativeTab: true },
    modules: { 'enhanced/settingspanel/ui-panel.js': defines('showEnhancedPanel') } });
  await boot.booted();
  const before = boot.asked.length;
  assert.equal(await boot.plugin.showEnhancedPanel(), 'result:showEnhancedPanel');
  assert.deepEqual(boot.asked.slice(before), ['subtitles,hidden-content-page-entry,hidden-content-page,settings']);
  await boot.plugin.loader.ensure(['settings-media-tags']);
  assert.deepEqual(boot.asked.slice(before + 1), ['tags,tag-item-editor,tag-direct-play,tag-poster-colours,tag-people,settings-media-tags']);

  // The plugin's configuration page (its Media Tags tab) loads both at boot, as it loaded the whole panel before.
  const admin = bootLoader(t, { manifest, groups, real: TAB_MODULES, url: 'http://jellyfin.test/web/index.html#/configurationpage?name=Jellyfin%20Enhanced' });
  await admin.booted();
  const loaded = admin.asked.flatMap(list => list.split(','));
  for (const id of ['tags', 'tag-direct-play', 'tag-poster-colours', 'tag-people', 'tag-item-editor', 'settings', 'settings-media-tags']) assert.ok(loaded.includes(id), `${id} on the configuration page`);
  // The item tag editor asks for the same group for its preview: bootstrap-tag-item-editor.test.mjs.
});

test('rating-sources loads with tags rather than core: settings still normalize at boot and Media Tags renders saved sources on first open', async t => {
  const manifest = manifestModules();
  const groups = rawGroups();
  const resolved = new Map(resolveGroups(manifest, groups).map(group => [group.id, group.scripts]));
  assert.ok(!resolved.get('core').includes('tags/rating-sources.js'), 'tags/rating-sources.js is no longer in core');
  assert.ok(resolved.get('tags').includes('tags/rating-sources.js'), 'tags/rating-sources.js is in the tags group');

  const asked = [];
  const gate = deferred();
  const h = createHarness({
    html: '<button id="opener">open</button>',
    JE: {
      pluginConfig: {
        HelpPanelAutocloseDelay: 60000, NativePosterTagsEnabled: true, TagStylesAllowUserPreset: true, Shortcuts: [],
        RatingTagsMinScore: 7, RatingTagsColorByScore: true,
      },
      userConfig: {
        settings: {
          tagLayoutSettingsVersion: 1, qualityTagsEnabled: false, ratingTagsEnabled: false, statusTagsEnabled: false,
          isAdmin: false, lastOpenedTab: 'ui',
          ratingTagsSources: ['bogus', 'imdb', 'imdb', 'trakt'],
          ratingTagsMinScore: 15,
          ratingTagsColorByScore: true,
        },
        settingsRevision: 'loaded', shortcuts: { Shortcuts: [] },
      },
      currentSettings: {}, pluginVersion: '1.2.3',
      t: englishT, toast() {}, keyListener() {}, initializeShortcuts() {}, state: { activeShortcuts: { x: 1 } },
      themer: { getThemeVariables: () => ({ panelBg: '#000', secondaryBg: '#111', primaryAccent: '#0af', altAccent: '#222', blur: '0px', textColor: '#fff', logo: '' }) },
      fontSizePresets: [{ size: 1 }, { size: 1 }, { size: 1 }], fontFamilyPresets: [{ family: 'sans-serif' }], subtitlePresets: [], subtitleTextEffectPresets: [],
      decodeSubtitleColor: () => ({ swatch: '#ffffff', alphaValue: 255 }), getSubtitleTextShadow: () => 'none',
    },
    apiClient: {
      getUrl: (path, query) => `http://jellyfin.test/${String(path).replace(/^\//, '')}${query ? `?${new URLSearchParams(query)}` : ''}`,
      ajax: async request => {
        const url = new URL(request.url);
        if (url.pathname.endsWith('/UserViews')) return { Items: [{ Id: KIDS, Name: 'Kids' }] };
        if (url.pathname.endsWith('/Genres')) return { Items: [{ Name: 'Drama' }] };
        if (url.pathname.endsWith('/Localization/Cultures')) return [{ TwoLetterISOLanguageName: 'fr', DisplayName: 'French' }];
        if (url.pathname.includes('/Items')) return { Items: [] };
        if (url.pathname.endsWith('/tag-styles')) return {};
        return null;
      },
    },
    globals: { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) },
  });
  t.after(() => h.close());
  h.window.Element.prototype.getClientRects = function () { return [{ width: 1, height: 1 }]; };
  h.load('contracts/bootstrap.js');
  for (const file of CORE.filter(path => path !== 'tags/rating-sources.js')) h.load(file);
  assert.equal(h.JE.ratingSources, undefined, 'rating-sources has not loaded at boot');

  h.JE.currentSettings = h.JE.loadSettings();
  assert.deepEqual([...h.JE.currentSettings.ratingTagsSources], ['imdb', 'trakt'], 'unknown and duplicate rating sources are stripped without rating-sources.js');
  assert.equal(h.JE.currentSettings.ratingTagsMinScore, 10, 'minimum score is clamped without rating-sources.js');
  assert.equal(h.JE.currentSettings.ratingTagsColorByScore, true);

  // Explicit empty array stays empty; omitted values inherit the server defaults.
  h.JE.userConfig.settings.ratingTagsSources = [];
  delete h.JE.userConfig.settings.ratingTagsMinScore;
  delete h.JE.userConfig.settings.ratingTagsColorByScore;
  const inherited = h.JE.loadSettings();
  assert.deepEqual([...inherited.ratingTagsSources], []);
  assert.equal(inherited.ratingTagsMinScore, 7);
  assert.equal(inherited.ratingTagsColorByScore, true);

  // Non-array ratingTagsSources yields null so callers inherit the server default list.
  h.JE.userConfig.settings.ratingTagsSources = 'imdb';
  assert.equal(h.JE.loadSettings().ratingTagsSources, null);

  h.JE.userConfig.settings.ratingTagsSources = ['imdb', 'trakt'];
  h.JE.userConfig.settings.ratingTagsMinScore = 8;
  h.JE.currentSettings = h.JE.loadSettings();
  h.JE.escapeHtml = h.JE.core.ui.escapeHtml;
  h.JE.core.dom ??= { afterNextPaint: callback => { h.window.setTimeout(callback, 20); } };
  for (const file of SHELL) h.load(`enhanced/settingspanel/${file}`);
  for (const name of ['wireShortcutEditor', 'wireHiddenContentListeners', 'wireLanguageControls']) h.JE.internals.enhancedUi[name] = () => {};
  h.load('enhanced/settingspanel/ui-panel.js');

  let loaded = false;
  h.JE.loader = {
    ensure: ids => {
      asked.push([...ids]);
      return gate.promise.then(() => {
        if (loaded) return;
        loaded = true;
        for (const file of ['core/tag-renderer-base.js', 'core/tag-layout.js', 'core/tag-look.js', 'tags/rating-sources.js', 'tags/tag-layout-styles.js']) h.load(file);
        for (const file of HUB) h.load(`enhanced/settingspanel/${file}`);
      });
    },
    state: () => ({ settings: 'ready', ...(loaded ? { tags: 'ready', 'settings-media-tags': 'ready' } : {}) }),
  };

  const settle = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(resolve => h.window.setTimeout(resolve, 0)); };
  await h.JE.showEnhancedPanel();
  await settle();
  assert.equal(h.JE.ratingSources, undefined, 'opening another section still does not load rating-sources');

  h.document.querySelector('.je-panel-nav-items [data-tab="media-tags"]').click();
  await settle();
  assert.deepEqual(asked, [['settings-media-tags']]);
  gate.resolve();
  await settle();

  assert.ok(h.JE.ratingSources, 'tags/rating-sources.js arrives with the tags group on first use');
  assert.ok(h.document.querySelector('#jeMediaTagsHub'), 'the Media Tags hub renders on first open');
  const checked = Array.from(h.document.querySelectorAll('#jeMediaTagsHub input[data-rating-source]:checked'), el => el.dataset.ratingSource);
  assert.deepEqual(checked, ['imdb', 'trakt']);
  assert.equal(h.document.querySelector('#jeMediaTagsHub select[data-rating-minimum]').value, '8');
  assert.equal(h.document.querySelector('#jeMediaTagsHub input[data-rating-color]').checked, true);
});
