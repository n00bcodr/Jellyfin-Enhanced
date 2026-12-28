const { test, expect } = require('@playwright/test');
const path = require('node:path');

test('User Settings row highlights during remote focus and opens with Enter', async ({ page }) => {
  await page.setContent(`
    <style>
      .emby-button:focus { outline: none !important; }
      .emby-button.show-focus:focus { background: #0088cc; }
    </style>
    <div id="myPreferencesMenuPage">
      <div class="verticalSection"><a class="emby-button show-focus" href="#controls">Controls</a></div>
    </div>`);
  await page.evaluate(() => {
    document.documentElement.className = 'layout-tv';
    // Jellyfin handles directional navigation between adjacent preferences.
    const menu = document.querySelector('.verticalSection');
    menu.addEventListener('keydown', event => {
      if (event.defaultPrevented) return;
      if (event.key === 'ArrowDown') event.target.nextElementSibling?.focus();
      if (event.key === 'ArrowUp') event.target.previousElementSibling?.focus();
    });
    menu.firstElementChild.focus();
    window.JellyfinEnhanced = {
      cdn: { font: () => 'about:blank' },
      showEnhancedPanel() { document.body.insertAdjacentHTML('beforeend', '<div role="dialog"></div>'); }
    };
  });
  for (const file of ['ui-styles.js', 'settingspanel/ui-entry-points.js']) {
    await page.addScriptTag({ path: path.resolve(__dirname, '../../Jellyfin.Plugin.JellyfinEnhanced/js/enhanced', file) });
  }
  await page.evaluate(() => {
    window.JellyfinEnhanced.injectGlobalStyles();
    window.JellyfinEnhanced.addUserPreferencesLink();
  });
  const link = page.getByRole('link', { name: 'Jellyfin Enhanced - User Settings' });
  const nativeColor = await page.locator('[href="#controls"]').evaluate(el => getComputedStyle(el).backgroundColor);
  await expect(link).not.toHaveCSS('background-color', nativeColor);
  await page.keyboard.press('ArrowDown');
  await expect(link).toBeFocused();
  await expect(link).toHaveCSS('background-color', nativeColor);
  await page.keyboard.press('ArrowUp');
  await expect(link).not.toHaveCSS('background-color', nativeColor);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(1);
});

test('Web avatar menu highlights Enhanced only while focused and keeps native activation', async ({ page }) => {
  await page.setContent(`
    <style>
      [role=menuitem] { display: block; padding: 12px; outline: none !important; }
      .MuiMenuItem-root.Mui-focusVisible { background-color: gray; }
    </style>
    <div id="app-user-menu">
      <div class="MuiBackdrop-root"></div>
      <div role="menu">
        <a role="menuitem" class="MuiMenuItem-root Mui-focusVisible" tabindex="-1" href="#/mypreferencesmenu"><span class="MuiListItemText-primary">Settings</span></a>
        <a role="menuitem" tabindex="-1" href="#other">Other</a>
      </div>
    </div>`);
  await page.evaluate(() => {
    document.documentElement.className = 'layout-desktop';
    const menu = document.querySelector('[role=menu]');
    // Simulate the host moving DOM focus. Enhanced should not intercept these keys.
    menu.addEventListener('keydown', event => {
      if (event.defaultPrevented) return;
      if (event.key === 'ArrowDown') event.target.nextElementSibling?.focus();
      if (event.key === 'ArrowUp') event.target.previousElementSibling?.focus();
    });
    menu.firstElementChild.focus();
    document.querySelector('.MuiBackdrop-root').onclick = () => document.querySelector('#app-user-menu').remove();
    window.JellyfinEnhanced = {
      cdn: { font: () => 'about:blank' },
      helpers: { onBodyMutation() {} },
      showEnhancedPanel() { document.body.insertAdjacentHTML('beforeend', '<div role="dialog"></div>'); }
    };
  });
  for (const file of ['ui-styles.js', 'settingspanel/ui-entry-points.js']) {
    await page.addScriptTag({ path: path.resolve(__dirname, '../../Jellyfin.Plugin.JellyfinEnhanced/js/enhanced', file) });
  }
  await page.evaluate(() => {
    window.JellyfinEnhanced.injectGlobalStyles();
    window.JellyfinEnhanced.addUserMenuLink();
  });
  const link = page.locator('#jellyfinEnhancedUserMenuLink');
  await expect(link).toHaveText('Jellyfin Enhanced');
  await expect(link).not.toHaveClass(/Mui-focusVisible/);
  await page.keyboard.press('ArrowDown');
  await expect(link).toBeFocused();
  await expect(link).toHaveCSS('background-color', 'rgb(128, 128, 128)');
  await page.keyboard.press('ArrowDown');
  await expect(link).not.toHaveClass(/Mui-focusVisible/);
  await page.keyboard.press('ArrowUp');
  await expect(link).toHaveClass(/Mui-focusVisible/);
  await page.keyboard.press('Enter');
  await expect(page.locator('#app-user-menu')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(1);
});
