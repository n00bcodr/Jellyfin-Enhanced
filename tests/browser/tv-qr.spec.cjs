const { test, expect } = require('@playwright/test');
const path = require('node:path');

test('TV QR badges clear the default button fill without losing remote focus', async ({ page }) => {
  await page.setContent(`
    <style>body { background: black; color: white; } button { background: white; }</style>
    <div class="je-more-info-modal active"><div id="ratings"></div></div>`);
  await page.evaluate(() => {
    window.JellyfinEnhanced = {
      core: { ui: { isTvLayout: () => true } }, internals: { moreInfoModal: {} },
      escapeHtml: String, t: key => key
    };
  });
  const dir = path.resolve(__dirname, '../../Jellyfin.Plugin.JellyfinEnhanced/js');
  for (const file of ['core/ui-kit.js', 'jellyseerr/moreinfo/more-info-modal-styles.js',
    'jellyseerr/moreinfo/more-info-modal-badges.js']) {
    await page.addScriptTag({ path: path.join(dir, file) });
  }
  await page.evaluate(() => {
    document.documentElement.classList.add('layout-tv');
    const ratings = {
      rt: { criticsScore: 91, audienceScore: 92, url: 'https://www.rottentomatoes.com/m/example' },
      imdb: { criticsScore: 8, url: 'https://www.imdb.com/title/tt1234567/' }
    };
    document.querySelector('#ratings').innerHTML = window.JellyfinEnhanced.internals.moreInfoModal
      .buildRatingLogos(ratings, { voteAverage: 7 }, 'movie', 1);
  });
  const badges = page.locator('button.je-more-info-rating-badge-item[data-qr]');
  await expect(badges).toHaveCount(4);
  for (const badge of await badges.all()) {
    await expect(badge).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(badge).toContainText(/\d/);
    await badge.focus();
    await expect(badge).toHaveCSS('outline-style', 'solid');
    await expect(badge).toHaveCSS('outline-width', '3px');
    await badge.blur();
  }
});
