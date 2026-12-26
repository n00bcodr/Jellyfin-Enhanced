const { test, expect, openPage, runScripts } = require('./helpers/shared-page.cjs');

// Upstream 412f7c72 (tests/browser/tv-trailer-controls.spec.cjs). Source-level browser coverage; YouTube is a stub, not
// webOS playback. Upstream stubs window.YT; this tree loads no YouTube script, so the stub is the embed page itself,
// served for YouTube's address and speaking its postMessage protocol from inside the player's sandboxed frame.
const EMBED_PAGE = `<!doctype html><script>
  const say = (event, info = null) => parent.postMessage(JSON.stringify({ event, info }), new URLSearchParams(location.search).get('origin'));
  addEventListener('message', ({ data, source }) => {
    if (source !== parent) return;
    const message = JSON.parse(data);
    if (message.event === 'listening') { say('initialDelivery', { playerState: -1, currentTime: 0, duration: 90 }); say('onReady'); }
    if (message.func === 'playVideo') say('onStateChange', 1);
    if (message.func === 'pauseVideo') say('onStateChange', 2);
  });
</script>`;

for (const viewport of [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }]) {
  // A television is no phone, and its sizes are set here: a phone notices no fault that Chromium and Firefox do not.
  test(`TV trailer controls fit and are operable at ${viewport.width}x${viewport.height}`, { tag: '@desktop-only' }, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openPage(page, '', { head: '<style>body { margin: 0; background: black; color: white; font: 20px sans-serif; }</style>' });
    await page.evaluate(() => {
      const state = { currentModal: null };
      window.JellyfinEnhanced = {
        internals: { moreInfoModal: {
          state, fetchMediaDetails: async id => ({ id }), fetchRatings: async () => null,
          buildModalContent: () => '<div class="modal-overlay"><button class="modal-close">Close</button><button class="trailer-item" data-video="ABCDEFGHIJK">First</button><button class="trailer-item" data-video="LMNOPQRSTUV">Second</button></div>',
          renderActions: () => {}, placeRatings: () => {}, showError: () => { throw new Error('More Info error'); }
        } },
        t: key => ({ tv_clip_play: 'Play', tv_clip_pause: 'Pause', awards_close: 'Close',
          tv_clip_previous: 'Previous trailer', tv_clip_next: 'Next trailer', tv_clip_auto_next: 'Auto next' }[key] || key)
      };
      window.ApiClient = { getCurrentUserId: () => 'u', getUrl: value => value };
    });
    await runScripts(page, ['core/ui-kit.js', 'jellyseerr/seerr-status.js', 'jellyseerr/moreinfo/more-info-modal-styles.js', 'jellyseerr/moreinfo/more-info-modal-init.js']);
    const embeds = [];
    await page.route('https://www.youtube-nocookie.com/**', route => {
      const url = new URL(route.request().url());
      embeds.push({ path: url.pathname, referer: route.request().headers().referer });
      return route.fulfill({ contentType: 'text/html', body: EMBED_PAGE });
    });
    await page.evaluate(async () => {
      document.documentElement.classList.add('layout-tv');
      await window.JellyfinEnhanced.jellyseerrMoreInfo.open(1, 'movie');
      const tile = document.querySelector('.trailer-item'); tile.focus(); tile.click();
    });
    // Only the opened trailer was requested; YouTube gets this page's origin, without its path.
    await expect.poll(() => embeds).toEqual([{ path: '/embed/ABCDEFGHIJK', referer: new URL('/', page.url()).href }]);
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
    await expect(page.locator('.je-clip-play')).toHaveText('Pause');
    await page.locator('.je-clip-play').click();
    await expect(page.locator('.je-clip-play')).toHaveText('Play');
    expect(embeds.map(embed => embed.path)).toEqual(['/embed/ABCDEFGHIJK', '/embed/LMNOPQRSTUV']);
    await page.keyboard.press('Escape');
    await expect(page.locator('.je-tv-clip')).toHaveCount(0);
    await expect(page.locator('.trailer-item').first()).toBeFocused();
    // A pointer press beside the trailer closes only the trailer; More Info can still be closed after it.
    await page.keyboard.press('Enter');
    await expect(page.locator('.je-tv-clip')).toHaveCount(1);
    await page.mouse.click(4, viewport.height / 2);
    await expect(page.locator('.je-tv-clip')).toHaveCount(0);
    await expect(page.locator('.je-more-info-modal')).toHaveCount(1);
    await page.locator('.modal-close').click();
    await expect(page.locator('.je-more-info-modal')).toHaveCount(0);
  });
}
