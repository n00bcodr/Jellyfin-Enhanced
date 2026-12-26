const { test: base, expect, runScripts, shortenTransitions, unpainted } = require('./helpers/shared-page.cjs');
const { controlTime, fastForward } = require('./helpers/fast-forward.cjs');
const test = base.extend({
  page: async ({ page }, use, testInfo) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // The page's security policy (fixture.html) refuses requests to any other host, as a console error.
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto('/');
    await shortenTransitions(page);
    if (!testInfo.title.includes('@visual')) await unpainted(page);
    await use(page);
    expect(errors, 'unexpected browser errors').toEqual([]);
  }
});
// A click and a callback; the season dialog (seerr-core-rewrite) saves through the same button in Firefox.
test('modal primary button invokes callback with selected fixture season once', { tag: '@chromium-only' }, async ({ page }) => {
  await page.getByRole('button', { name: 'Open request' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByLabel('Season', { exact: true }).selectOption('2');
  await page.getByRole('button', { name: 'Request', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('#output')).toHaveText('Requested season 2');
  expect(await page.evaluate(() => [saved, closeCount])).toEqual([1, 1]);
});
// A keyboard; the dialog's phone size is "modal fits viewport".
test('keyboard focus stays within modal and Escape cleans up across repeated opens', { tag: '@desktop-only' }, async ({ page }) => {
  for (let i = 1; i <= 3; i++) {
    await page.locator('#open').click();
    await expect(page.locator('#season')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByRole('button', { name: 'Request', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('#season')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await page.evaluate(() => closeCount)).toBe(i);
    await expect(page.locator('body')).not.toHaveClass(/jellyseerr-modal-is-open/);
  }
});
// The history is the engine's, not the screen's.
test('cancel and browser Back close without submitting', { tag: '@desktop-only' }, async ({ page }) => {
  await page.locator('#open').click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.locator('#open').click();
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => [saved, closeCount])).toEqual([0, 2]);
});
test('modal fits viewport and has labelled controls @visual', async ({ page }) => {
  await page.evaluate(() => openRequest('Synthetic Series'));
  await page.evaluate(() => document.fonts.ready);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Season', { exact: true })).toBeFocused();
  await expect(dialog.getByRole('button', { name: 'Request', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
  const bounds = await page.locator('.jellyseerr-season-content').boundingBox();
  const viewport = page.viewportSize();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height + 1);
  await expect(page).toHaveScreenshot('request-modal.png', { animations: 'disabled', maxDiffPixelRatio: 0.002 });
});
// The order of history and hash events is the engine's, not the screen's.
test('SPA navigation deduplicates push/replace/hash events and unsubscribes', { tag: '@desktop-only' }, async ({ page }) => {
  const result = await page.evaluate(() => {
    const urls=[]; const unsubscribe=JellyfinEnhanced.core.navigation.onNavigate(()=>urls.push(location.hash));
    history.pushState({}, '', '#/home');
    history.pushState({}, '', '#/home');
    history.replaceState({}, '', '#/details?id=one');
    window.dispatchEvent(new PopStateEvent('popstate'));
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    unsubscribe(); history.pushState({}, '', '#/search');
    return urls;
  });
  expect(result).toEqual(['#/home', '#/details?id=one']);
});

// A television's remote is a keyboard, and its page no phone's.
test.describe('TV layout remote navigation', { tag: '@desktop-only' }, () => {
  test.beforeEach(async ({ page }) => {
    await page.evaluate(() => document.documentElement.classList.add('layout-tv'));
  });

  test('request dialog select opens an in-dialog list and Back closes only the list', async ({ page }) => {
    await controlTime(page);
    await page.evaluate(() => {
      const api = JellyfinEnhanced.jellyseerrModal;
      const request = api.create({ title: 'Advanced request', subtitle: 'Fixture', bodyHtml: api.createAdvancedOptionsHTML('movie'), onSave: () => {}, onClose: () => { closeCount++; } });
      request.show();
      api.populateAdvancedOptions(request.modalElement, { servers: [
        { id: 1, name: 'Alpha', isDefault: true, is4k: false, activeProfileId: 10, activeDirectory: '/movies',
          qualityProfiles: [{ id: 10, name: 'HD' }, { id: 11, name: 'Remux' }], rootFolders: [{ path: '/movies', freeSpace: 0 }] }
      ] }, 'movie', false);
    });
    await fastForward(page, 200);
    const select = page.locator('#movie-quality');
    await expect(select).toHaveValue('10');
    await select.focus();
    await page.keyboard.press('Enter');
    const options = page.locator('.jellyseerr-tv-picker-option');
    await expect(options).toHaveText(['jellyseerr_quality_placeholder', 'HD', 'Remux']);
    await expect(options.nth(1)).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(options).toHaveCount(0);
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(select).toBeFocused();
    expect(await page.evaluate(() => closeCount)).toBe(0);

    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(options).toHaveCount(0);
    await expect(select).toHaveValue('11');
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('pause screen keeps the remote keys away from the player behind it', async ({ page }) => {
    await page.evaluate(() => {
      JellyfinEnhanced.session = { onUserChange: () => {} };
      JellyfinEnhanced.currentSettings = { pauseScreenEnabled: true };
      JellyfinEnhanced.helpers.onBodyMutation = () => ({ unsubscribe: () => {} });
      localStorage.setItem('jellyfin_credentials', JSON.stringify({ Servers: [{ Id: 'server-a', UserId: 'user-a', AccessToken: 'test' }] }));
      window.ApiClient = { serverId: () => 'server-a', getCurrentUserId: () => 'user-a' };
      window.reachedPlayer = 0;
      document.addEventListener('keydown', () => { window.reachedPlayer++; });
    });
    await runScripts(page, ['enhanced/player/pausescreen.js']);
    await page.evaluate(() => {
      JellyfinEnhanced.initializePauseScreen();
      JellyfinEnhanced.pauseScreenInstance.showOverlay();
    });
    const content = page.locator('#pause-screen-content');
    const close = page.locator('#pause-screen-close-btn');
    await expect(content).toBeFocused();

    await page.keyboard.press('ArrowRight');
    await expect(close).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(content).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(close).toBeFocused();
    expect(await page.evaluate(() => window.reachedPlayer)).toBe(0);

    await page.keyboard.press('Enter');
    await expect(page.locator('#pause-screen-overlay')).toHaveAttribute('aria-hidden', 'true');
    expect(await page.evaluate(() => window.reachedPlayer)).toBe(0);

    await page.evaluate(() => JellyfinEnhanced.pauseScreenInstance.showOverlay());
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-screen-overlay')).toHaveAttribute('aria-hidden', 'true');
    expect(await page.evaluate(() => window.reachedPlayer)).toBe(0);
  });
});
