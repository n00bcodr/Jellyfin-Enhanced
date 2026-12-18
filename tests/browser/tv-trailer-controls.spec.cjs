const { test, expect } = require('@playwright/test');
const path = require('node:path');

// Source-level browser coverage; the YouTube API is a stub, not webOS playback.
for (const viewport of [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }]) {
  test(`TV trailer controls fit and are operable at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    // Give Firefox a real document origin for the modal's history.pushState().
    // Fulfill the navigation locally; the fixture does not need a web server.
    const fixtureUrl = 'http://tv-trailer.test/';
    await page.route(fixtureUrl, route => route.fulfill({
      contentType: 'text/html',
      body: '<style>body { margin: 0; background: black; color: white; font: 20px sans-serif; }</style>'
    }));
    await page.goto(fixtureUrl);
    await page.evaluate(() => {
      const state = { currentModal: null };
      window.JellyfinEnhanced = {
        internals: { moreInfoModal: {
          state, fetchMediaDetails: async id => ({ id }), fetchRatings: async () => null,
          buildModalContent: () => '<div class="modal-overlay"><button class="modal-close">Close</button><button class="trailer-item" data-video="ABCDEFGHIJK">First</button><button class="trailer-item" data-video="LMNOPQRSTUV">Second</button></div>',
          renderActions: () => {}, showError: () => { throw new Error('More Info error'); }
        } },
        t: key => ({ tv_clip_play: 'Play', tv_clip_pause: 'Pause', awards_close: 'Close',
          tv_clip_previous: 'Previous trailer', tv_clip_next: 'Next trailer', tv_clip_auto_next: 'Auto next' }[key] || key)
      };
      window.ApiClient = { getCurrentUserId: () => 'u', getUrl: value => value };
      window.players = [];
      window.YT = { Player: class {
        constructor(element, options) {
          this.options = options;
          window.players.push(this);
          setTimeout(() => options.events.onReady(), 0);
        }
        playVideo() { this.options.events.onStateChange({ data: 1 }); }
        pauseVideo() { this.options.events.onStateChange({ data: 2 }); }
        destroy() {}
      } };
    });
    const dir = path.resolve(__dirname, '../../Jellyfin.Plugin.JellyfinEnhanced/js');
    for (const file of ['core/ui-kit.js', 'jellyseerr/moreinfo/more-info-modal-styles.js',
      'jellyseerr/moreinfo/more-info-modal-init.js']) await page.addScriptTag({ path: path.join(dir, file) });
    await page.evaluate(async () => {
      document.documentElement.classList.add('layout-tv');
      await window.JellyfinEnhanced.jellyseerrMoreInfo.open(1, 'movie');
      const tile = document.querySelector('.trailer-item'); tile.focus(); tile.click();
    });
    const row = page.locator('.je-clip-controls');
    const screen = page.locator('.je-clip-screen');
    await expect(page.locator('.je-clip-play')).toHaveText('Pause');
    const boxes = await row.locator('button, input').evaluateAll(nodes => nodes.map(node => {
      const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    }));
    const rowBox = await row.boundingBox();
    const screenBox = await screen.boundingBox();
    expect(screenBox.width).toBeGreaterThan(viewport.width * 0.85);
    expect(rowBox.y + rowBox.height).toBeLessThanOrEqual(viewport.height);
    for (const box of boxes) {
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(viewport.width);
      expect(box.top).toBeGreaterThanOrEqual(rowBox.y);
      expect(box.bottom).toBeLessThanOrEqual(rowBox.y + rowBox.height);
    }
    await expect(page.locator('.je-clip-prev')).toBeDisabled();
    await page.locator('.je-clip-next').focus();
    await expect(page.locator('.je-clip-next')).toHaveCSS('outline-style', 'solid');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('input[type=checkbox]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('input[type=checkbox]')).not.toBeChecked();
    await page.locator('.je-clip-next').click();
    await expect(page.locator('.je-clip-next')).toBeDisabled();
    await expect(page.locator('.je-clip-close')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('.je-tv-clip')).toHaveCount(0);
    await expect(page.locator('.trailer-item').first()).toBeFocused();
  });
}
