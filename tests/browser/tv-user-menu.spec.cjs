// Upstream 893c1d5b (tests/browser/tv-user-menu.spec.cjs): the two links to JE's settings in Jellyfin's own menus show the focus as
// the rows beside them do. Jellyfin's styles and its way through a menu with the arrows are stand-ins; the links are JE's own.
const { test, expect, openPage, runScripts, sharedRuntime } = require('./helpers/shared-page.cjs');

/** Jellyfin's page with JE's links put into it by `method`; the arrow keys go from row to row of `menu`, as Jellyfin's do. */
async function pageWith(page, { body, style, layout, menu, method }) {
  await openPage(page, body, { head: `<style>${style}</style>` });
  await page.evaluate(({ layout, menu }) => {
    document.documentElement.classList.add(layout);
    const rows = document.querySelector(menu);
    rows.addEventListener('keydown', event => {
      if (event.defaultPrevented) return;
      if (event.key === 'ArrowDown') event.target.nextElementSibling?.focus();
      if (event.key === 'ArrowUp') event.target.previousElementSibling?.focus();
    });
    rows.firstElementChild.focus();
    window.JellyfinEnhanced = {
      t: key => ({ panel_menu_link_user_settings: 'Jellyfin Enhanced - User Settings' }[key] ?? key),
      cdn: { font: () => 'about:blank' }, helpers: { debounce: run => run, onBodyMutation() {} }, core: { navigation: { onViewPage() {} }, dom: {} },
      showEnhancedPanel() { document.body.insertAdjacentHTML('beforeend', '<div role="dialog">Settings</div>'); },
    };
  }, { layout, menu });
  await runScripts(page, [...sharedRuntime(), 'enhanced/ui-styles.js', 'enhanced/settingspanel/ui-entry-points.js']);
  await page.evaluate(method => { window.JellyfinEnhanced.injectGlobalStyles(); window.JellyfinEnhanced[method](); }, method);
}

// A television is no phone.
test('on a TV the row to JE\'s settings is highlighted while the remote is on it, as the row above, and OK opens them', { tag: '@desktop-only' }, async ({ page }) => {
  await pageWith(page, {
    layout: 'layout-tv', menu: '.verticalSection', method: 'addUserPreferencesLink',
    style: '.emby-button:focus { outline: none !important; } .emby-button.show-focus:focus { background: #0088cc; }',
    body: '<div id="myPreferencesMenuPage"><div class="verticalSection"><a class="emby-button show-focus" href="#controls">Controls</a></div></div>',
  });
  const link = page.getByRole('link', { name: 'Jellyfin Enhanced - User Settings' }), above = page.locator('[href="#controls"]');
  const highlight = 'rgb(0, 136, 204)';
  await expect(above).toHaveCSS('background-color', highlight);
  await expect(link).not.toHaveCSS('background-color', highlight);
  await page.keyboard.press('ArrowDown');
  await expect(link).toBeFocused();
  await expect(link).toHaveCSS('background-color', highlight);
  await page.keyboard.press('ArrowUp');
  await expect(link).not.toHaveCSS('background-color', highlight);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(1);
});

// A phone has no arrow keys.
test('in the avatar menu JE\'s row is highlighted only while the keyboard is on it, and Enter closes the menu and opens the settings', { tag: '@desktop-only' }, async ({ page }) => {
  await pageWith(page, {
    layout: 'layout-desktop', menu: '[role=menu]', method: 'addUserMenuLink',
    style: '[role=menuitem] { display: block; padding: 12px; outline: none !important; } .MuiMenuItem-root.Mui-focusVisible { background-color: gray; }',
    // (MUI marks the row that has the focus. JE's is a copy of this one, made while it has it.)
    body: `<div id="app-user-menu"><div class="MuiBackdrop-root" onclick="this.parentElement.remove()"></div><div role="menu">
      <a role="menuitem" class="MuiMenuItem-root Mui-focusVisible" tabindex="-1" href="#/mypreferencesmenu"><span class="MuiListItemText-primary">Settings</span></a>
      <a role="menuitem" tabindex="-1" href="#other">Other</a></div></div>`,
  });
  const link = page.locator('#jellyfinEnhancedUserMenuLink'), highlight = 'rgb(128, 128, 128)';
  await expect(link).toHaveText('Jellyfin Enhanced');
  await expect(link).not.toHaveCSS('background-color', highlight);
  await page.keyboard.press('ArrowDown');
  await expect(link).toBeFocused();
  await expect(link).toHaveCSS('background-color', highlight);
  await page.keyboard.press('ArrowDown');
  await expect(link).not.toHaveCSS('background-color', highlight);
  await page.keyboard.press('ArrowUp');
  await expect(link).toHaveCSS('background-color', highlight);
  await page.keyboard.press('Enter');
  await expect(page.locator('#app-user-menu')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(1);
});

// A television is no phone.
test('on a TV the button for a random theme is highlighted while the remote is on it, also when it is switched on', { tag: '@desktop-only' }, async ({ page }) => {
  await openPage(page, '<div class="verticalSection"><h2 class="headerUsername">User</h2><a class="lnkUserProfile" href="#profile">Profile</a></div>', {
    head: '<style>.emby-button.show-focus:focus { background: var(--jf-palette-primary-main); color: var(--jf-palette-primary-contrastText); }</style>',
  });
  await page.evaluate(() => {
    document.documentElement.classList.add('layout-tv');
    document.documentElement.style.cssText = '--jf-palette-primary-main: rgb(0, 136, 204); --jf-palette-primary-contrastText: rgb(1, 2, 3)';
    // Jellyfin's own upgrade of a button, on a TV.
    const create = document.createElement.bind(document);
    document.createElement = (tag, is) => { const made = create(tag); if (is === 'emby-button') made.classList.add('emby-button', 'show-focus'); return made; };
    window.ApiClient = { getCurrentUserId: () => 'user-a' };
    window.JellyfinEnhanced = { t: key => key, cdn: { url: () => 'about:blank' }, helpers: { onBodyMutation: () => ({ unsubscribe() {} }) } };
  });
  await runScripts(page, [...sharedRuntime(), 'extras/theme-selector.js']);
  await page.evaluate(() => window.JellyfinEnhanced.initializeThemeSelector());
  const button = page.locator('#random-theme-button');
  for (const on of [false, true]) {
    await button.evaluate((element, on) => { element.classList.toggle('active', on); element.blur(); }, on);
    await expect(button).not.toHaveCSS('background-color', 'rgb(0, 136, 204)');
    await button.focus();
    await expect(button).toHaveCSS('background-color', 'rgb(0, 136, 204)');
    await expect(button).toHaveCSS('color', 'rgb(1, 2, 3)');
  }
});
