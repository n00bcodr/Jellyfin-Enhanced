import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHarness, deferred, englishT, jsRoot } from '../helpers/harness.mjs';
import { manifestModules, rawGroups, resolveGroups } from '../helpers/eval-reads.mjs';
import { TAB_MODULES, bootLoader, defines } from '../helpers/loader-harness.mjs';

// The settings panel opens without its Media Tags section's code (component group "settings-media-tags", which
// brings every tag group): JE.showEnhancedPanel builds the panel with a placeholder section, asks the loader for the
// group, and builds the hub into that section when it arrives. These tests drive the real panel host (ui-panel.js),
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
 * With `paint`, JE.core.dom.afterNextPaint holds its callbacks until the test runs them (`paint()`).
 * With `settingsReply` (a deferred), the panel's settings refresh answers with what it resolves to.
 * @param {{loaded?: boolean, stored?: object, phone?: boolean, loader?: boolean, paint?: boolean, settingsReply?: {promise: Promise<object|null>}}} [options]
 */
function setup(t, { loaded = false, stored = {}, phone = false, loader = true, paint = false, settingsReply = null } = {}) {
  const writes = [], toasts = [], calls = [], asked = [], paints = [];
  const gate = deferred();
  const media = { matches: phone, addEventListener() {}, removeEventListener() {} };
  const h = createHarness({
    html: '<button id="opener">open</button>',
    JE: {
      pluginConfig: { HelpPanelAutocloseDelay: 60000, NativePosterTagsEnabled: true, TagStylesAllowUserPreset: true, Shortcuts: [] },
      userConfig: { settings: { tagLayoutSettingsVersion: 1, qualityTagsEnabled: true, ratingTagsEnabled: true, statusTagsEnabled: true, ...stored }, shortcuts: { Shortcuts: [] } },
      currentSettings: {}, pluginVersion: '1.2.3',
      t: englishT, toast: message => toasts.push(String(message)), keyListener() {}, initializeShortcuts() {}, state: { activeShortcuts: { x: 1 } },
      themer: { getThemeVariables: () => ({ panelBg: '#000', secondaryBg: '#111', primaryAccent: '#0af', altAccent: '#222', blur: '0px', textColor: '#fff', logo: '' }) },
      fontSizePresets: [{ size: 1 }, { size: 1 }, { size: 1 }], fontFamilyPresets: [{ family: 'sans-serif' }], subtitlePresets: [], subtitleTextEffectPresets: [],
      decodeSubtitleColor: () => ({ swatch: '#ffffff', alphaValue: 255 }), getSubtitleTextShadow: () => 'none', getSubtitleColors: () => ({ textColor: '#fff', bgColor: '#000' }),
    },
    apiClient: {
      getUrl: (path, query) => `http://jellyfin.test/${String(path).replace(/^\//, '')}${query ? `?${new URLSearchParams(query)}` : ''}`,
      ajax: async request => {
        const url = new URL(request.url);
        if (request.type && request.type !== 'GET') {
          const body = typeof request.data === 'string' ? JSON.parse(request.data) : request.data ?? null;
          writes.push(url.pathname.endsWith('/settings.json') ? body : { [`${request.type} ${url.pathname}`]: body });
          return null;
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
  for (const file of CORE) h.load(file);
  h.JE.currentSettings = h.JE.loadSettings();
  h.JE.escapeHtml = h.JE.core.ui.escapeHtml;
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
    h.JE.loader = { ensure: ids => { asked.push([...ids]); return gate.promise.then(loadHub); } };
  }
  if (paint) h.JE.core.dom = { afterNextPaint: fn => paints.push(fn) };
  const settle = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(resolve => h.window.setTimeout(resolve, 0)); };
  const $ = selector => h.document.querySelector(selector);
  /** Record the tag start-up and redraw calls the controls make (wrapping any real ones). */
  const spy = () => {
    for (const name of SPIES) {
      const real = h.JE[name];
      h.JE[name] = (...args) => { calls.push(name); return typeof real === 'function' ? real(...args) : undefined; };
    }
  };
  return {
    ...h, ui, writes, toasts, calls, asked, gate, settle, $, spy, loadHub,
    /** The page paints: run what waited for it. */
    paint() { paints.splice(0).forEach(fn => fn()); },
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
    /** Let the Media Tags group "arrive" and the panel build it. */
    async arrive() { gate.resolve(); await settle(); },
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
  const tag = el.tagName.toLowerCase();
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

test('the panel opens at once with a Media Tags placeholder, asks for settings-media-tags, and builds the hub into that section', async t => {
  const h = setup(t);
  await h.open();
  assert.ok(h.panel(), 'the panel is open before the Media Tags code has arrived');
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
  const eager = setup(t, { loaded: true, stored });
  const lazy = setup(t, { stored });
  await eager.open();
  await lazy.open();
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

test('the Media Tags code is asked for only after the panel has painted, and still loads when the panel closed first', async t => {
  const h = setup(t, { paint: true });
  await h.open();
  assert.ok(h.panel(), 'the panel is built');
  assert.ok(h.$('.je-pane-loading'));
  assert.deepEqual(h.asked, [], 'nothing asked for before the first paint');
  h.paint();
  assert.deepEqual(h.asked, [['settings-media-tags']]);
  await h.arrive();
  assert.ok(h.$('#jeMediaTagsHub'));

  // Closed before the first paint: the code still loads (as opening the panel always loaded it), nothing is built.
  const quick = setup(t, { paint: true });
  await quick.open();
  quick.$('#closeSettingsPanel').click();
  quick.paint();
  assert.deepEqual(quick.asked, [['settings-media-tags']]);
  await quick.arrive();
  assert.equal(quick.panel(), null);
  assert.equal(quick.ui.mediaTagsHub ?? null, null);
  assert.equal(typeof quick.ui.wireMediaTagsHub, 'function', 'the code ran');
});

test('a panel that opens on Media Tags waits for it, as before; on a phone it opens at once on the section list', async t => {
  const wide = setup(t, { stored: { lastOpenedTab: 'media-tags' } });
  const opening = wide.JE.showEnhancedPanel();
  await wide.settle();
  assert.deepEqual(wide.asked, [['settings-media-tags']]);
  assert.equal(wide.panel(), null, 'nothing is shown before the section it opens on');
  const placeholders = [];
  new wide.window.MutationObserver(() => { if (wide.$('.je-pane-loading')) placeholders.push(true); }).observe(wide.document.body, { childList: true, subtree: true });
  wide.gate.resolve();
  await opening;
  await wide.settle();
  assert.ok(wide.$('#jeMediaTagsHub'), 'opened with the hub in it');
  assert.ok(wide.section().classList.contains('active'), 'on Media Tags');
  assert.deepEqual(placeholders, [], 'never a placeholder');
  assert.equal(wide.asked.length, 1);

  const phone = setup(t, { stored: { lastOpenedTab: 'media-tags' }, phone: true });
  await phone.open();
  assert.ok(phone.panel(), 'a phone starts on the section list: no wait');
  assert.ok(phone.$('.je-pane-loading'));
  await phone.arrive();
  assert.ok(phone.$('#jeMediaTagsHub'));
});

test('a panel that opens on Media Tags asks for it alongside the settings refresh; refreshed settings naming another section open it at once', async t => {
  const reply = deferred();
  const h = setup(t, { stored: { lastOpenedTab: 'media-tags' }, settingsReply: reply });
  const opening = h.JE.showEnhancedPanel();
  await h.settle();
  assert.deepEqual(h.asked, [['settings-media-tags']], 'asked for while the settings refresh is still on its way');
  h.gate.resolve();
  await h.settle();
  assert.equal(h.panel(), null, 'nothing is shown before the settings arrive');
  reply.resolve(null);
  await opening;
  await h.settle();
  assert.ok(h.$('#jeMediaTagsHub'), 'opened with the hub in it');
  assert.ok(h.section().classList.contains('active'), 'on Media Tags');
  assert.equal(h.asked.length, 1, 'asked for once');

  // Another device left the panel on UI Settings: the refreshed settings decide, so the panel opens at once.
  const moved = deferred();
  const other = setup(t, { stored: { lastOpenedTab: 'media-tags' }, settingsReply: moved });
  // plugin.js's key conversion (first letter lower case); the reply below is already in camelCase.
  other.JE.toCamelCase = value => value;
  const otherOpening = other.JE.showEnhancedPanel();
  await other.settle();
  assert.deepEqual(other.asked, [['settings-media-tags']]);
  moved.resolve({ tagLayoutSettingsVersion: 1, qualityTagsEnabled: true, ratingTagsEnabled: true, statusTagsEnabled: true, lastOpenedTab: 'ui' });
  await otherOpening;
  await other.settle();
  assert.ok(other.panel(), 'open before the Media Tags code has arrived');
  assert.ok(other.$('.je-pane[data-pane="ui"]').classList.contains('active'), 'on UI Settings');
  assert.ok(other.$('.je-pane-loading'), 'Media Tags is the placeholder');
  await other.arrive();
  assert.ok(other.$('#jeMediaTagsHub'));
  assert.equal(other.document.querySelectorAll('#jeMediaTagsHub').length, 1);
});

test('closing the panel before the section arrives builds nothing; the next open finds it loaded', async t => {
  const h = setup(t);
  await h.open();
  h.$('#closeSettingsPanel').click();
  assert.equal(h.panel(), null);
  await h.arrive();
  assert.equal(h.panel(), null, 'not reopened');
  assert.equal(h.ui.mediaTagsHub ?? null, null, 'no hub wired into a closed panel');
  assert.equal(h.ui.tagGroupEditor ?? null, null, 'nor its group editor');
  assert.equal(h.document.querySelector('#jeMediaTagsHub'), null);
  await h.open();
  assert.ok(h.$('#jeMediaTagsHub'), 'built at once');
  assert.equal(h.$('.je-pane-loading'), null);
  assert.equal(h.asked.length, 1, 'not asked for again');
});

test('the section is not built for another user, or into a panel that was closed and opened again', async t => {
  const h = setup(t);
  await h.open();
  h.window.ApiClient.getCurrentUserId = () => 'user-b';
  await h.arrive();
  assert.ok(h.$('.je-pane-loading'), 'the other user\'s panel keeps its placeholder');
  assert.equal(h.$('#jeMediaTagsHub'), null);
  assert.deepEqual(h.writes, []);

  // Close and open again while the code is still on its way: only the panel on screen gets the section, once.
  const again = setup(t);
  await again.open();
  await again.JE.showEnhancedPanel(); // the toggle closes it
  assert.equal(again.panel(), null);
  await again.open();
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
  assert.equal(h.navButton().style.display, '', 'Media Tags matches now');
  assert.ok(h.results().some(label => label.startsWith('Label density')), `results: ${h.results().join(', ')}`);
  assert.equal(h.document.activeElement, typed, 'typing goes on where it was');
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
  assert.ok(h.results().length > 3 && h.results().slice(0, 3).join() === 'One,Two,Three', `results: ${h.results().join(', ')}`);
  assert.ok(h.results().some(label => label.startsWith('Label density')));
  assert.equal(h.document.activeElement.firstChild.textContent, 'Two', 'still the second result, so Enter runs the one chosen');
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
  await h.open();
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
  await h.open();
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
  assert.deepEqual(groups.find(group => group.id === 'settings').after, undefined, 'the shell needs no tag group');

  // A stock user (no tag type on), Hidden Content on as a Home tab: the panel opens with the shell and the Hidden
  // Content page only (its "Manage hidden content" asks the page whether it can show itself).
  const boot = bootLoader(t, { manifest, groups, real: TAB_MODULES, publicConfig: { HiddenContentEnabled: true, HiddenContentUseNativeTab: true },
    modules: { 'enhanced/settingspanel/ui-panel.js': defines('showEnhancedPanel') } });
  await boot.booted();
  const before = boot.asked.length;
  assert.equal(await boot.plugin.showEnhancedPanel(), 'result:showEnhancedPanel');
  assert.deepEqual(boot.asked.slice(before), ['page-chrome,hidden-content-page-entry,hidden-content-page,settings']);
  await boot.plugin.loader.ensure(['settings-media-tags']);
  assert.deepEqual(boot.asked.slice(before + 1), ['tags,tag-direct-play,tag-poster-colours,tag-people,settings-media-tags']);

  // The plugin's configuration page (its Media Tags tab) loads both at boot, as it loaded the whole panel before.
  const admin = bootLoader(t, { manifest, groups, real: TAB_MODULES, url: 'http://jellyfin.test/web/index.html#/configurationpage?name=Jellyfin%20Enhanced' });
  await admin.booted();
  const loaded = admin.asked.flatMap(list => list.split(','));
  for (const id of ['tags', 'tag-direct-play', 'tag-poster-colours', 'tag-people', 'settings', 'settings-media-tags']) assert.ok(loaded.includes(id), `${id} on the configuration page`);

  // The item tag editor's preview is the panel's: it asks for the group that holds it.
  assert.match(readFileSync(resolve(jsRoot, 'tags/tag-item-editor.js'), 'utf8'), /JE\.loader\?\.ensure\(\['settings-media-tags'\]\)/);
});
