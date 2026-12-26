// The generated discovery and recommendations scripts in a real browser, on the emitted core runtime
// and scroll engine with real layout. Only Seerr's card renderer and the HTTP answers are fixtures.
const { test, expect, openPage, runScriptsRouted } = require('./helpers/shared-page.cjs');
const scripts = ['core/navigation.js', 'core/session.js', 'core/lifecycle.js', 'core/dom-observer.js', 'core/ui-kit.js', 'core/api-client.js',
  'enhanced/helpers.js', 'jellyseerr/seerr-status.js', 'jellyseerr/request-manager.js', 'jellyseerr/seamless-scroll.js',
  'jellyseerr/discovery/discovery-entry.js', 'jellyseerr/discovery/discovery-filter-utils.js', 'jellyseerr/discovery/discovery-base.js', 'jellyseerr/discovery/genre-discovery.js',
  ...['styles', 'catalog', 'data', 'render', 'page', 'category', 'init', 'custom-tab'].map(name => `jellyseerr/recommendations/recommendations-${name}.js`)];
const head = `<style>
  body{margin:0;background:#101010;color:#eee;font-family:sans-serif}
  .hide{display:none!important}
  .card{display:inline-block;width:160px;height:240px;margin:4px;background:#333;vertical-align:top}
  .itemsContainer{min-height:10px}
  .emby-scroller{overflow:auto;white-space:nowrap}
  .scrollSlider{display:inline-block;white-space:nowrap}
</style>`;
const shell = `
  <div class="jellyfinEnhancedSection"></div>
  <div class="mainAnimatedPages">
    <div class="page libraryPage mainAnimatedPage" id="list"><div class="verticalSection"><div class="itemsContainer"></div></div></div>
    <div class="page mainAnimatedPage hide" id="indexPage"><div class="tabContent is-active" id="home-tab"></div></div>
  </div>`;
const pageOf = (url, base, kind) => {
  const page = Number(url.searchParams.get('page'));
  return { totalPages: 12, results: Array.from({ length: 20 }, (_, index) => ({ id: base + (page - 1) * 20 + index, mediaType: kind })) };
};
function answer(url) {
  const p = url.pathname;
  if (p.endsWith('/JellyfinEnhanced/genre/g1')) return { id: 'g1', name: 'Comedy', type: 'Genre' };
  if (p.endsWith('/tmdb/genres/tv')) return [{ id: 35, name: 'Comedy' }];
  if (p.endsWith('/tmdb/genres/movie')) return [{ id: 36, name: 'Comedy' }];
  if (p.includes('/discover/tv')) return pageOf(url, 1000, 'tv');
  if (p.includes('/discover/trending')) return pageOf(url, 5000, url.searchParams.get('page') % 2 ? 'movie' : 'tv');
  if (p.includes('/discover/')) return pageOf(url, 3000, 'movie');
  return null;
}
// While `holding` is set, feed pages after the first are not answered yet (`release` answers them): a test can then
// see a feed that has re-read only its first page, however fast the engine would go on filling its read-ahead buffer.
const feed = { holding: false, held: [] };
async function release() {
  feed.holding = false;
  for (const route of feed.held.splice(0)) await route.fulfill({ contentType: 'application/json', body: JSON.stringify(answer(new URL(route.request().url()))) }).catch(() => {});
}
async function boot(page) {
  feed.holding = false;
  feed.held.length = 0;
  await openPage(page, shell, { head, hash: '#/list?genreId=g1' });
  await page.evaluate(() => {
    const who = window.who = { user: 'user-a', server: 'server-a' };
    window.ApiClient = {
      getCurrentUserId: () => who.user, serverId: () => who.server, accessToken: () => `token-${who.user}`,
      getUrl: path => `${location.origin}${path}`, getItem: async () => ({})
    };
    window.JellyfinEnhanced = {
      internals: {}, t: key => key, cdn: { selfhst: () => 'data:,' }, nativeTabs: { register() {} },
      pluginConfig: { RecommendationsPageEnabled: true, JellyseerrShowGenreDiscovery: true },
      jellyseerrAPI: { checkUserStatus: async () => ({ active: true }), fetchGenreSlider: async () => [{ id: 7, name: 'Comedy', backdrops: [] }] },
      jellyseerrUI: {
        createJellyseerrCard: item => {
          const card = document.createElement('div');
          card.className = 'card';
          card.dataset.id = String(item.id);
          return card;
        },
        releasePosters() {}
      }
    };
  });
  await runScriptsRouted(page, scripts, () => page.route('**/JellyfinEnhanced/**', route => {
    const url = new URL(route.request().url());
    if (feed.holding && url.pathname.includes('/discover/') && url.searchParams.get('page') !== '1') { feed.held.push(route); return undefined; }
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(answer(url)) });
  }));
}
const visibleCards = (page, scope) => page.locator(`${scope} .card:visible`);

test('generated discovery and recommendations page, filter, sort, paginate, close and leave no account data', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await boot(page);

  // Discovery: both feeds interleave, and the real engine pages as the viewer scrolls.
  const section = '.jellyseerr-genre-discovery-section';
  await expect(page.locator(`${section} .sectionTitle`)).toHaveText('discovery_more_with_genre');
  // A desktop window is near the end of the first page of 40 at once; a phone, with fewer cards in a row, only after scrolling.
  const phone = page.viewportSize().width <= 768;
  await expect.poll(() => page.locator(`${section} .card`).count()).toBeGreaterThan(phone ? 39 : 40);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const beforeScroll = await page.locator(`${section} .card`).count();
  await expect.poll(async () => {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    return page.locator(`${section} .card`).count();
  }).toBeGreaterThan(beforeScroll);
  expect(await page.evaluate(sel => {
    const seen = [...document.querySelectorAll(`${sel} .card`)].map(card => card.dataset.id);
    return new Set(seen).size === seen.length;
  }, section)).toBe(true);

  // The filter hides by class, and sorting re-reads the feed from the top.
  if (phone) {
    // Once scrolled, a phone's header has the types behind its Filters button.
    await page.locator(`${section} .jellyseerr-filters-btn`).click();
    await page.locator('.jellyseerr-sort-menu .actionSheetMenuItem[data-group="type"][data-id="movies"]').click();
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.locator('.jellyseerr-sort-menu')).toHaveCount(0);
  } else await page.locator(`${section} .jellyseerr-filter-btn[data-mode="movies"]`).click();
  await expect(page.locator(`${section} [data-media-type="tv"]`).first()).toBeHidden();
  const sortRequest = page.waitForRequest(request => request.url().includes('sortBy=first_air_date.desc'));
  // Hold the pages after the first, so the re-read first page can be seen before the engine fills its buffer further.
  feed.holding = true;
  await page.locator(`${section} .jellyseerr-sort-btn`).click();
  await page.locator('.jellyseerr-sort-menu .actionSheetMenuItem[data-id="release_date.desc"]').click();
  await sortRequest;
  // Reloaded from page 1: both types are on the page, with the filter still hiding the series.
  await expect.poll(() => page.locator(`${section} .card`).count()).toBe(40);
  await expect(page.locator(`${section} [data-media-type="tv"]`).first()).toBeHidden();
  await expect(page.locator(`${section} .card`).first()).toHaveAttribute('data-id', '1000');
  await release();

  // Standalone page: leaving the list removes its section; rows and tiles render.
  await page.evaluate(() => { window.JellyfinEnhanced.recommendationsPage.showPage(); });
  await expect(page).toHaveURL(/#\/recommendations$/);
  await expect(page.locator(section)).toHaveCount(0);
  await expect(page.locator('#je-recommendations-page .je-recommendations-section')).toHaveCount(9);
  await expect(page.locator('#je-recommendations-page .je-tile-logo').first()).toHaveAttribute('loading', 'lazy');

  // Category page: both media types, filter, sort, and paging through the category's own scroller.
  await page.locator('#je-recommendations-page a.sectionTitleTextButton').first().click();
  const category = '#je-recommendations-category-page';
  await expect(page.locator(`${category}:not(.hide)`)).toHaveCount(1);
  await expect(page.locator('#je-recommendations-page')).toBeHidden();
  await expect.poll(() => page.locator(`${category} .card`).count()).toBeGreaterThan(19);
  await expect(page.locator(`${category} .jellyseerr-filter-btn`)).toHaveCount(3);
  await page.locator(`${category} .jellyseerr-filter-btn[data-mode="tv"]`).click();
  await expect.poll(() => visibleCards(page, category).count()).toBeGreaterThan(0);
  expect(await page.locator(`${category} [data-media-type="movie"]:visible`).count()).toBe(0);
  if (process.env.JE_BROWSER_SHOTS) await page.screenshot({ path: testInfo.outputPath('category.png') });
  await page.locator('#je-recommendations-category-back').click();
  await expect(page.locator('#je-recommendations-page')).toBeVisible();
  await expect(page.locator(`${category} .card`)).toHaveCount(0);
  await expect(page).toHaveURL(/#\/recommendations$/);
  await expect(page.locator('#je-recommendations-page .je-recommendations-section')).toHaveCount(9);
  if (process.env.JE_BROWSER_SHOTS) await page.screenshot({ path: testInfo.outputPath('recommendations.png') });

  // Another account: nothing rendered for the first one stays anywhere in the page.
  await page.evaluate(() => { window.who.user = 'user-b'; window.JellyfinEnhanced.session.checkNow('test'); });
  await expect(page.locator('#je-recommendations-page')).toBeHidden();
  await expect(page.locator('#je-recommendations-container .card')).toHaveCount(0);
  expect(await page.evaluate(() => window.JellyfinEnhanced.internals.recommendationsPage.state.renders.size)).toBe(0);
  expect(errors).toEqual([]);
});

// Each browser brings a page back to its place in its own way, and only when the rows are there in time.
test('Back from a category shows the same rows at the same place, also when their answers are old', async ({ page }) => {
  await boot(page);
  // Jellyfin's own (scripts/libraryMenu.js): each page that is shown starts at its top.
  await page.evaluate(() => { document.addEventListener('pageshow', event => { if (!event.detail.isRestored) window.scrollTo(0, 0); }); });
  await page.evaluate(() => { window.JellyfinEnhanced.recommendationsPage.showPage(); });
  const own = '#je-recommendations-page';
  await expect(page.locator(`${own} .je-recommendations-section`)).toHaveCount(9);
  await expect(page.locator(`${own} .je-reco-rows > [role="status"][aria-label]`)).toHaveCount(0); // (Nothing is loading any more.)
  for (const old of [false, true]) {
    const stood = await page.evaluate(sel => {
      window.scrollTo(0, 500);
      window.rows = [...document.querySelectorAll(`${sel} .je-recommendations-section`)];
      const at = window.scrollY;
      window.aside = window.rows[7].querySelector('.emby-scroller');
      window.aside.scrollLeft = 120;
      window.rows[2].querySelector('a.sectionTitleTextButton').click();
      return at;
    }, own);
    expect(stood).toBe(500);
    await expect.poll(() => page.locator('#je-recommendations-category-page .card').count()).toBeGreaterThan(19);
    await page.evaluate(clear => { window.scrollTo(0, 200); if (clear) window.JellyfinEnhanced.requestManager.clearCache(); }, old);
    await page.locator('#je-recommendations-category-back').click();
    await expect(page.locator(own)).toBeVisible();
    await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(stood);
    expect(await page.evaluate(sel => [...document.querySelectorAll(`${sel} .je-recommendations-section`)].every((row, index) => row === window.rows[index]), own)).toBe(true);
    expect(await page.evaluate(() => window.aside.scrollLeft), 'a row that was scrolled to the side').toBe(120);
  }
});

// Upstream 6b8c9218: themes such as ElegantFin make the details page's .detailSection a four-column grid, and a discovery
// section placed in it (section-chassis.ts appends it there) sat in the first column only, its cards in a quarter of the page.
// One standard grid rule; the page itself runs in all three above.
test('a discovery section spans the whole details section when a theme lays that out as a grid', { tag: '@chromium-only' }, async ({ page }) => {
  await boot(page);
  const widths = await page.evaluate(() => {
    const detail = document.createElement('div');
    detail.className = 'detailSection';
    detail.style.cssText = 'display:grid;grid-template-columns:repeat(4,minmax(0,1fr));width:800px';
    const overview = document.createElement('div');
    overview.textContent = 'Overview';
    const section = document.createElement('div');
    section.className = 'verticalSection jellyseerr-discovery-section';
    // A row of cards wider than the page: it scrolls inside the section instead of widening it.
    const row = document.createElement('div');
    row.className = 'itemsContainer';
    row.style.cssText = 'display:flex;width:2000px';
    section.append(row);
    detail.append(overview, section);
    document.body.append(detail);
    return { detail: detail.getBoundingClientRect().width, section: section.getBoundingClientRect().width };
  });
  expect(widths.detail).toBe(800);
  expect(widths.section).toBe(800);
});

test('the pinned title bar on Recommendations and its list pages follows the theme ground and stays readable', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    // Jellyfin's own tab buttons inherit the theme text colour rather than the browser's default ButtonText.
    document.head.append(Object.assign(document.createElement('style'), { textContent: '.emby-tab-button{color:inherit;background:transparent}' }));
    document.getElementById('list').classList.add('hide');
    const indexPage = document.getElementById('indexPage');
    indexPage.classList.remove('hide');
    const mount = document.createElement('div');
    mount.id = 'je-recommendations-container-tab';
    document.getElementById('home-tab').appendChild(mount);
    window.location.hash = '#/home';
    window.JellyfinEnhanced.recommendationsPage.renderForCustomTab(mount);
  });
  await expect(page.locator('#je-recommendations-container-tab .je-recommendations-section')).toHaveCount(9);

  const themes = [
    { name: 'light', vars: { '--jf-palette-background-default': '#f2f2f2', '--jf-palette-common-backgroundChannel': '255 255 255', '--jf-palette-text-primary': '#000', '--jf-palette-text-primaryChannel': '0 0 0' }, bg: '#f2f2f2', color: 'rgba(0, 0, 0, 0.87)', expectRgb: [242, 242, 242] },
    { name: 'appletv', vars: { '--jf-palette-background-default': '#d5e9f2', '--jf-palette-common-backgroundChannel': '255 255 255', '--jf-palette-text-primary': 'rgba(0, 0, 0, 0.87)', '--jf-palette-text-primaryChannel': '0 0 0' }, bg: '#d5e9f2', color: 'rgba(0, 0, 0, 0.87)', expectRgb: [213, 233, 242] },
    { name: 'dark', vars: { '--jf-palette-background-default': '#101010', '--jf-palette-common-backgroundChannel': '0 0 0', '--jf-palette-text-primary': '#fff', '--jf-palette-text-primaryChannel': '255 255 255' }, bg: '#101010', color: 'rgba(255, 255, 255, 0.7)', expectRgb: [16, 16, 16] },
    { name: 'blueradiance', vars: { '--jf-palette-background-default': '#033361', '--jf-palette-common-backgroundChannel': '0 0 0', '--jf-palette-text-primary': '#eee', '--jf-palette-text-primaryChannel': '255 255 255' }, bg: '#033361', color: 'rgba(255, 255, 255, 0.9)', expectRgb: [3, 51, 97] },
    { name: 'purplehaze', vars: { '--jf-palette-background-default': '#230c33', '--jf-palette-common-backgroundChannel': '0 0 0', '--jf-palette-text-primary': '#f8f8fe', '--jf-palette-text-primaryChannel': '255 255 255' }, bg: '#230c33', color: 'rgba(248, 248, 254, 0.973)', expectRgb: [35, 12, 51] },
    { name: 'wmc', vars: { '--jf-palette-background-default': '#0f3562', '--jf-palette-common-backgroundChannel': '0 0 0', '--jf-palette-text-primary': '#eee', '--jf-palette-text-primaryChannel': '255 255 255' }, bg: '#0f3562', color: 'rgba(255, 255, 255, 0.9)', expectRgb: [15, 53, 98] },
    { name: 'channel-commas', vars: { '--jf-palette-common-backgroundChannel': '255, 255, 255', '--jf-palette-text-primary': '#000', '--jf-palette-text-primaryChannel': '0 0 0' }, bg: '#f2f2f2', color: 'rgba(0, 0, 0, 0.87)', expectRgb: [255, 255, 255] },
    { name: 'fallback', vars: {}, bg: '#101010', color: '#eee', expectRgb: [8, 14, 20] },
  ];

  // An unguarded var()-containing color-mix() or space/slash rgba() overrides the fallback at parse time and turns
  // the bar transparent (IACVT) on older engines; the theme override must sit behind @supports with literal colours.
  const stuckRules = await page.evaluate(() => {
    const sheet = document.getElementById('je-recommendations-tile-styles')?.sheet;
    const unconditional = [];
    const guarded = [];
    for (const rule of sheet?.cssRules ?? []) {
      if (rule instanceof CSSStyleRule && rule.selectorText.includes('.je-stuck::before')) {
        unconditional.push({ selector: rule.selectorText, bg: rule.style.backgroundColor });
      } else if (rule instanceof CSSSupportsRule) {
        for (const inner of rule.cssRules) {
          if (inner instanceof CSSStyleRule && inner.selectorText.includes('.je-stuck::before')) {
            guarded.push({ condition: rule.conditionText, selector: inner.selectorText, bg: inner.style.backgroundColor });
          }
        }
      }
    }
    return { unconditional, guarded };
  });
  expect(stuckRules.unconditional.length, 'plain fallback rule outside @supports').toBeGreaterThan(0);
  for (const rule of stuckRules.unconditional) {
    expect(rule.bg, 'fallback rule must be a plain literal colour with no var()/color-mix()').toBe('rgba(8, 14, 20, 0.82)');
  }
  expect(stuckRules.guarded.length, 'color-mix() override inside @supports').toBeGreaterThan(0);
  for (const rule of stuckRules.guarded) {
    expect(rule.condition).toMatch(/color-mix\(/);
    expect(rule.condition).not.toMatch(/var\(/);
    expect(rule.bg).toMatch(/color-mix\(/);
  }

  async function applyTheme(theme) {
    await page.evaluate(async t => {
      const root = document.documentElement;
      for (const name of ['--jf-palette-background-default', '--jf-palette-common-backgroundChannel', '--jf-palette-text-primary', '--jf-palette-text-primaryChannel']) {
        root.style.removeProperty(name);
      }
      for (const [name, value] of Object.entries(t.vars)) root.style.setProperty(name, value);
      document.body.style.background = t.bg;
      document.body.style.color = t.color;
      // Flush style so any CSS background-color transition starts, then wait for it to finish.
      for (const el of document.querySelectorAll('.je-recommendations-title, #je-recommendations-category-header')) {
        void getComputedStyle(el, '::before').backgroundColor;
      }
      await Promise.all(document.getAnimations().map(a => a.finished.catch(() => {})));
    }, theme);
  }

  async function measureBar(barSelector, textSelectors) {
    await page.evaluate(async sel => {
      const bar = document.querySelector(sel);
      if (bar) void getComputedStyle(bar, '::before').backgroundColor;
      await Promise.all(document.getAnimations().map(a => a.finished.catch(() => {})));
    }, barSelector);
    await expect.poll(async () => page.evaluate(sel => {
      const bar = document.querySelector(sel);
      if (!bar || !bar.classList.contains('je-stuck')) return 0;
      const bg = getComputedStyle(bar, '::before').backgroundColor;
      const nums = bg.startsWith('color(srgb') ? bg.match(/[\d.]+/g).map((n, i) => (i < 3 ? n * 255 : Number(n))) : bg.match(/[\d.]+/g).map(Number);
      return nums[3] ?? 1;
    }, barSelector)).toBeGreaterThan(0.8);

    return page.evaluate(({ sel, texts }) => {
      const channels = colour => colour.startsWith('color(srgb')
        ? colour.match(/[\d.]+/g).map((n, i) => (i < 3 ? n * 255 : Number(n)))
        : colour.match(/[\d.]+/g).map(Number);
      const over = (top, below) => {
        const alpha = top[3] ?? 1;
        return [0, 1, 2].map(i => top[i] * alpha + below[i] * (1 - alpha));
      };
      const lum = rgb => {
        const [r, g, b] = rgb.map(c => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const contrast = (a, b) => {
        const [high, low] = [lum(a), lum(b)].sort((x, y) => y - x);
        return (high + 0.05) / (low + 0.05);
      };
      const bar = document.querySelector(sel);
      const pageBg = channels(getComputedStyle(document.body).backgroundColor).slice(0, 3);
      const before = channels(getComputedStyle(bar, '::before').backgroundColor);
      const barGround = over(before, pageBg);
      const ratios = texts.map(q => {
        const el = bar.querySelector(q);
        const ink = over(channels(getComputedStyle(el).color), barGround);
        return [q, Number(contrast(ink, barGround).toFixed(2))];
      });
      return {
        rgb: before.slice(0, 3).map(Math.round),
        alpha: Number((before[3] ?? 1).toFixed(2)),
        ratios,
      };
    }, { sel: barSelector, texts: textSelectors });
  }

  // Pin the Home tab's title bar by scrolling down.
  await page.evaluate(() => { window.scrollTo(0, 400); });
  await expect(page.locator('#je-recommendations-container-tab .je-recommendations-title')).toHaveClass(/je-stuck/);

  for (const theme of themes) {
    await applyTheme(theme);
    const seen = await measureBar('#je-recommendations-container-tab .je-recommendations-title', [
      '.je-page-title',
      '.jellyseerr-filter-btn:not(.emby-tab-button-active)',
      '.jellyseerr-filters-btn',
    ]);
    expect(seen.ratios.filter(([, ratio]) => ratio < 4.5), `${theme.name} Home bar contrast`).toEqual([]);
    expect(seen.alpha, `${theme.name} Home bar alpha`).toBeCloseTo(0.82, 1);
    for (let i = 0; i < 3; i++) {
      expect(Math.abs(seen.rgb[i] - theme.expectRgb[i]), `${theme.name} Home bar channel ${i} (${seen.rgb})`).toBeLessThanOrEqual(2);
    }
  }

  // Open a list page behind Recommendations ("Trending") and pin its header by scrolling.
  await page.evaluate(() => { window.scrollTo(0, 0); });
  await page.locator('#je-recommendations-container-tab a.sectionTitleTextButton').first().click();
  await expect(page.locator('#je-recommendations-category-page:not(.hide)')).toHaveCount(1);
  await expect.poll(() => page.locator('#je-recommendations-category-page .card').count()).toBeGreaterThan(19);
  await page.evaluate(() => { window.scrollTo(0, 400); });
  await expect(page.locator('#je-recommendations-category-header')).toHaveClass(/je-stuck/);

  for (const theme of themes) {
    await applyTheme(theme);
    const seen = await measureBar('#je-recommendations-category-header', [
      '#je-recommendations-category-title',
      '.jellyseerr-filter-btn:not(.emby-tab-button-active)',
      '.jellyseerr-filters-btn',
      '.jellyseerr-sort-btn',
    ]);
    expect(seen.ratios.filter(([, ratio]) => ratio < 4.5), `${theme.name} category bar contrast`).toEqual([]);
    expect(seen.alpha, `${theme.name} category bar alpha`).toBeCloseTo(0.82, 1);
    for (let i = 0; i < 3; i++) {
      expect(Math.abs(seen.rgb[i] - theme.expectRgb[i]), `${theme.name} category bar channel ${i} (${seen.rgb})`).toBeLessThanOrEqual(2);
    }
  }
});
