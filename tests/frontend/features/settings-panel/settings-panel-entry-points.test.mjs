// The ways into the settings panel: Jellyfin's drawer and its user preferences.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../../helpers/harness.mjs';
import { liveFixture } from '../../helpers/live.mjs';

test('the entries of the settings panel in Jellyfin\'s menus are named in another language at once, in their place', t => {
  const { live, change } = liveFixture(); let language = 'en', look;
  const h = createHarness({
    html: '<div class="mainDrawer"><div class="libraryMenuOptions"></div></div><div id="myPreferencesMenuPage"><div class="verticalSection"></div></div>',
    JE: { live, t: key => `${language}:${key}`, core: { navigation: { onViewPage() {} }, dom: {} },
      helpers: { debounce: run => run, onBodyMutation: (_name, run) => { look = run; }, getSidebarContainer: () => h.document.querySelector('.mainDrawer') } }
  });
  t.after(() => h.close());
  h.load('enhanced/settingspanel/ui-entry-points.js');
  h.JE.addPluginMenuButton(); look(); h.JE.addUserPreferencesLink();
  const drawer = h.document.getElementById('jellyfinEnhancedSettingsLink'), preferences = h.document.getElementById('jellyfinEnhancedUserPrefsLink');
  const names = () => [drawer.querySelector('.navMenuOptionText').textContent, preferences.querySelector('.listItemBodyText').textContent];
  assert.deepEqual(names(), ['en:panel_menu_link', 'en:panel_menu_link_user_settings']);
  language = 'de'; change({ words: true });
  assert.deepEqual(names(), ['de:panel_menu_link', 'de:panel_menu_link_user_settings']);
  assert.ok(drawer.isConnected && preferences.isConnected, 'whoever is on one of them stays there');
});
