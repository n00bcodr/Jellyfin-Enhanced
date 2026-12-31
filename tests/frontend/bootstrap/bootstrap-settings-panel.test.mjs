import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';

const toggles = ['autoPauseToggle', 'autoResumeToggle', 'autoPipToggle', 'autoSkipIntroToggle', 'autoSkipOutroToggle', 'autoSkipRecapToggle', 'autoSkipPreviewToggle', 'autoSkipCommercialToggle',
  'randomButtonToggle', 'randomUnwatchedOnly', 'randomScopeCurrentContainer', 'showWatchProgressToggle', 'showFileSizesToggle', 'showItemBitrateToggle',
  'showAudioLanguagesToggle', 'removeContinueWatchingToggle', 'qualityTagsToggle', 'genreTagsToggle', 'pauseScreenToggle',
  'languageTagsToggle', 'ratingTagsToggle', 'ageRatingTagsToggle', 'statusTagsToggle', 'logoTagsToggle', 'customTagsToggle', 'peopleTagsToggle', 'tagsHideOnHoverToggle',
  'disableCustomSubtitleStyles', 'longPress2xEnabled', 'pipButtonEnabled', 'jumpBackButtonEnabled', 'subtitleSyncButtonEnabled', 'nativePosterTagsToggle'];
function setup(t, config = {}) {
  const writes = [], toasts = [], delays = [];
  const h = createHarness({ html: toggles.map(id => `<input type="checkbox" id="${id}">`).join('') + '<input id="pauseScreenDelayInput"><div id="statusTagsSubToggles">' + ['statusTagsSchedule', 'statusTagsMilestones', 'statusTagsSeriesStatus'].map(key => `<div class="je-quality-cat-row" data-cat-key="${key}"><input id="${key}Toggle" type="checkbox"></div>`).join('') + '</div>',
    JE: { pluginConfig: config, userConfig: { settings: {}, shortcuts: { Shortcuts: [] } }, currentSettings: {},
      t: (key, params) => params?.feature ? `${params.feature}:${params.status}` : key, toast: message => toasts.push(message), initializePauseScreen: () => delays.push(h.JE.currentSettings.pauseScreenDelaySeconds) }, apiClient: { ajax: async request => { writes.push(request); } } });
  t.after(() => h.close());
  h.load('tags/rating-sources.js'); h.load('enhanced/config.js'); h.JE.currentSettings = h.JE.loadSettings();
  h.load('enhanced/settingspanel/ui-panel-settings.js');
  h.JE.internals.enhancedUi.wireSettingsListeners({ resetAutoCloseTimer() {} });
  return { ...h, writes, toasts, delays, async change(id, value) {
    const input = h.document.getElementById(id);
    if (input.type === 'checkbox') input.checked = value; else input.value = value;
    input.dispatchEvent(new h.window.Event('change', { bubbles: true }));
    await new Promise(resolve => setImmediate(resolve));
  } };
}

for (const [input, expected] of [['0', 5], ['-3', 1], ['200', 60], ['12', 12], ['invalid', 5]]) {
  test(`pause delay ${input} persists clamped value ${expected} to the real settings endpoint`, async t => {
    const h = setup(t); await h.change('pauseScreenDelayInput', input);
    assert.deepEqual(h.delays, [expected], 'the open player has it');
    assert.equal(h.writes.length, 1);
    assert.ok(h.writes[0].url.endsWith('/user-a/settings-document'));
    assert.equal(JSON.parse(h.writes[0].data).Settings.pauseScreenDelaySeconds, expected);
  });
}

test('pause delay digit keys do not bubble into host playback shortcuts', t => {
  const h = setup(t); let keys = 0; h.document.addEventListener('keydown', () => keys++);
  h.document.getElementById('pauseScreenDelayInput').dispatchEvent(new h.window.KeyboardEvent('keydown', { key: '5', bubbles: true }));
  assert.equal(keys, 0);
});

test("a remote's Back in the pause delay field reaches the settings, which close with it", t => {
  const h = setup(t); let keys = 0; h.document.addEventListener('keydown', () => keys++);
  h.document.getElementById('pauseScreenDelayInput').dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'GoBack', keyCode: 461, bubbles: true }));
  assert.equal(keys, 1);
});

for (const enabled of [false, true]) test(`native poster preference is editable only with server feature enabled=${enabled}`, async t => {
  const h = setup(t, { NativePosterTagsEnabled: enabled }); await h.change('nativePosterTagsToggle', false);
  assert.equal(h.writes.length, enabled ? 1 : 0);
  assert.equal(h.JE.userConfig.settings.useNativePosterTags, enabled ? false : undefined);
  if (enabled) assert.equal(JSON.parse(h.writes[0].data).Settings.useNativePosterTags, false);
});

test('subtitle sync button setting starts from the admin default, keeps a personal choice, saves and updates the player', async t => {
  const inherited = setup(t, { SubtitleSyncButtonEnabled: true });
  assert.equal(inherited.JE.currentSettings.subtitleSyncButtonEnabled, true);
  assert.equal(setup(t, {}).JE.currentSettings.subtitleSyncButtonEnabled, false);
  const h = setup(t, { SubtitleSyncButtonEnabled: true });
  h.JE.userConfig.settings.subtitleSyncButtonEnabled = false;
  h.JE.currentSettings = h.JE.loadSettings();
  assert.equal(h.JE.currentSettings.subtitleSyncButtonEnabled, false, 'a personal choice wins over the admin default');
  let updates = 0;
  h.JE.addSubtitleSyncButton = () => updates++;
  await h.change('subtitleSyncButtonEnabled', true);
  assert.equal(JSON.parse(h.writes.at(-1).data).Settings.subtitleSyncButtonEnabled, true);
  assert.equal(updates, 1);
  assert.deepEqual(h.toasts, ['feature_subtitle_sync_button:status_enabled']);
});

test('quality toggle initializes on enable and removes overlays on disable while persisting each choice', async t => {
  const h = setup(t); let initialized = 0; h.JE.initializeQualityTags = () => initialized++;
  await h.change('qualityTagsToggle', true);
  assert.equal(initialized, 1); assert.equal(h.JE.currentSettings.qualityTagsEnabled, true);
  h.document.body.insertAdjacentHTML('beforeend', '<div class="quality-overlay-container"></div><div class="genre-overlay-container"></div>');
  await h.change('qualityTagsToggle', false);
  assert.equal(h.document.querySelector('.quality-overlay-container'), null);
  assert.ok(h.document.querySelector('.genre-overlay-container'));
  assert.equal(h.writes.length, 2);
  assert.equal(JSON.parse(h.writes[1].data).Settings.qualityTagsEnabled, false);
});


for (const key of ['statusTagsSchedule', 'statusTagsMilestones', 'statusTagsSeriesStatus']) {
  test(`${key} uses the delegated panel handler, saves and refreshes status badges`, async t => {
    const h = setup(t);
    let refreshed = 0;
    h.JE.currentSettings.statusTagsEnabled = true;
    h.JE.reinitializeStatusTags = () => refreshed++;
    await h.change(`${key}Toggle`, false);
    assert.equal(JSON.parse(h.writes.at(-1).data).Settings[key], false);
    assert.equal(refreshed, 1);
    await h.change(`${key}Toggle`, true);
    assert.equal(JSON.parse(h.writes.at(-1).data).Settings[key], true);
    assert.equal(refreshed, 2);
  });
}

test('release notes releases the settings dialog before opening its secondary modal', async t => {
  const steps = [];
  const h = createHarness({
    html: '<input id="randomIncludeMovies"><input id="randomIncludeShows"><button id="releaseNotesBtn">Notes</button>',
    JE: { internals: { enhancedUi: { showReleaseNotesNotification: async () => steps.push('notes') } } },
  });
  t.after(() => h.close());
  h.load('enhanced/settingspanel/ui-panel-settings.js');
  h.JE.internals.enhancedUi.wireMiscSettingsControls({ closePanel: () => steps.push('close'), resetAutoCloseTimer: () => steps.push('timer') });
  h.document.getElementById('releaseNotesBtn').click();
  await Promise.resolve();
  assert.deepEqual(steps, ['close', 'notes'], 'no closed-panel auto-close timer is restarted');
});


test('a personal status save remembers web date context without changing legacy layout or implicit native opt-in', async t => {
  const h = setup(t);
  h.JE.currentSettings.statusTagsEnabled = true;
  h.JE.currentSettings.tagLayoutSettingsVersion = 0;
  h.JE.getStatusDateContext = () => ({ locale: 'de-DE', timeZone: 'Australia/Perth' });
  await h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
  const saved = JSON.parse(h.writes.at(-1).data).Settings;
  assert.equal(saved.nativePosterDateLocale, 'de-DE');
  assert.equal(saved.nativePosterTimeZone, 'Australia/Perth');
  assert.equal(saved.tagLayoutSettingsVersion, 0);
  assert.equal(saved.useNativePosterTags, null);
  assert.equal(h.JE.currentSettings.nativePosterTimeZone, undefined, 'the save snapshot leaves browser presentation unchanged');
});

/** A stand-in pipeline whose waitForServerCache resolves when the test says the server's warm finished. */
function logoPipeline(h, entries) {
  const state = { entries, waits: 0, stops: 0, redraws: 0, finish: null };
  h.JE.initializeLogoTags = () => {};
  h.JE.reinitializeLogoTags = () => state.redraws++;
  h.JE.tagPipeline = {
    serverEntries: () => state.entries,
    waitForServerCache: ready => { state.waits++; return new Promise(resolve => { state.finish = () => resolve(ready(state.entries)); }); },
    stopWaitingForServerCache: () => { state.stops++; },
  };
  return state;
}

test('switching Logos on for the first user redraws the group once the server republished entries with logos', async t => {
  const h = setup(t, { TagCacheServerMode: true });
  const state = logoPipeline(h, [{ Type: 'Movie' }]);
  await h.change('logoTagsToggle', true);
  assert.equal(state.waits, 1, 'waits for the background warm');
  assert.equal(state.redraws, 0, 'nothing to redraw before it lands');
  state.entries = [{ Type: 'Movie', Logos: [{ kind: 'provider', name: 'Netflix' }] }];
  state.finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.redraws, 1, 'the cards on the page get their logos without a reload');
  assert.equal(JSON.parse(h.writes.at(-1).data).Settings.logoTagsEnabled, true);
});

test('switching Logos on when entries already carry logos needs no wait, and switching off ends a wait without a redraw', async t => {
  const h = setup(t, { TagCacheServerMode: true });
  const state = logoPipeline(h, [{ Type: 'Movie', Logos: [{ kind: 'studio', name: 'A24' }] }]);
  await h.change('logoTagsToggle', true);
  assert.equal(state.waits, 0);
  state.entries = [{ Type: 'Movie' }];
  await h.change('logoTagsToggle', false);
  await h.change('logoTagsToggle', true);
  await h.change('logoTagsToggle', false);
  assert.equal(state.waits, 1);
  assert.equal(state.stops, 2);
  state.entries = [{ Type: 'Movie', Logos: [{ kind: 'studio', name: 'A24' }] }];
  state.finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.redraws, 0, 'the group is off again: nothing is redrawn');
});
