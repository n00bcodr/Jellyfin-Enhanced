import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHarness } from '../helpers/harness.mjs';
import { toCamelCase, toPascalCase } from '../../../client/src/bootstrap/loader/keys.ts';

const file = name => new URL(`../fixtures/${name}.json`, import.meta.url);
const read = name => JSON.parse(readFileSync(file(name), 'utf8'));

/** What the settings code of the browser makes of these documents of the server. */
function settings(t, stored, pluginConfig) {
  const h = createHarness({ JE: { userConfig: { settings: stored, shortcuts: { shortcuts: [] } }, pluginConfig, toCamelCase, toPascalCase } });
  t.after(() => h.close());
  for (const script of ['core/media-language.js', 'tags/rating-sources.js', 'enhanced/config.js']) h.load(script);
  return JSON.parse(JSON.stringify(h.JE.loadSettings()));
}

// Every value somebody starts with in the browser. The list shows a changed one in the diff of the change that causes it,
// whichever code decides it; new-user.json and plugin-configuration.json are the same for the server. Run with
// JE_UPDATE_FIXTURES=1 to rewrite it.
test('a new user starts with the listed values in the browser', t => {
  const current = `${JSON.stringify({
    'on a new server': settings(t, toCamelCase(read('new-user').Settings), read('plugin-configuration')),
    'when the server says nothing': settings(t, {}, {}),
  }, null, 2)}\n`;
  if (process.env.JE_UPDATE_FIXTURES === '1') writeFileSync(file('new-user-in-browser'), current);
  assert.deepEqual(JSON.parse(current), read('new-user-in-browser'),
    'a new user starts with something else than fixtures/new-user-in-browser.json says. If that is meant, run this test with JE_UPDATE_FIXTURES=1 and commit the list; the maintainer says yes to every changed line');
});

// The server answers with no settings when it cannot read the stored ones. These defaults have another name than the setting (JeSettingsController.cs, UserSettingAliases).
test("somebody whose stored settings cannot be read gets the administrator's defaults, also those with another name", t => {
  const given = settings(t, {}, { DefaultSubtitleStyle: 3, DefaultSubtitleSize: 4, DefaultSubtitleFont: 2, DefaultSubtitleTextEffect: 1, DefaultLanguage: 'de', WatchProgressDefaultMode: 'time' });
  const { selectedStylePresetIndex, selectedFontSizePresetIndex, selectedFontFamilyPresetIndex, selectedTextEffectPresetIndex, displayLanguage, watchProgressMode } = given;
  assert.deepEqual([selectedStylePresetIndex, selectedFontSizePresetIndex, selectedFontFamilyPresetIndex, selectedTextEffectPresetIndex, displayLanguage, watchProgressMode], [3, 4, 2, 1, 'de', 'time']);
});
