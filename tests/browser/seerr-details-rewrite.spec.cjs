const { test, expect, openPage, runScripts, sharedRuntime } = require('./helpers/shared-page.cjs');
const { controlTime, fastForward } = require('./helpers/fast-forward.cjs');

// A small journey through the emitted Seerr details scripts in a real browser: real history,
// layout, IntersectionObserver and CSS, with the Seerr facades stubbed behind a fixture page.
const scripts = ['seerr-status', 'ui/ui-icons', 'ui/ui-styles', 'modal', ...['styles', 'data', 'seasons', 'badges', 'render', 'actions-tv', 'actions', 'init'].map(part => `moreinfo/more-info-modal-${part}`),
  'hss-discovery-handler', 'issue-reporter', 'seamless-scroll'].map(name => `jellyseerr/${name}.js`);
const fixture = `
  <div class="discover-card" data-tmdb-id="603" data-media-type="movie" style="width:200px;height:120px;background:#333">Discover</div>
  <section id="feed"><div class="itemsContainer"></div></section>`;

async function setup(page) {
  await openPage(page, fixture, { hash: '#!/home' });
  await controlTime(page);
  await page.evaluate(() => {
    window.requests = [];
    window.reportCalls = [];
    const css = id => { let el = document.getElementById(id); if (!el) { el = document.createElement('style'); el.id = id; document.head.append(el); } return el; };
    window.ApiClient = { getCurrentUserId: () => 'alice', accessToken: () => 'token', getUrl: value => value, getItem: async () => ({}),
      ajax: async request => (request.url.includes('/status') ? { active: true } : { Items: [] }) };
    window.JellyfinEnhanced = { pluginConfig: { TmdbEnabled: true, JellyseerrEnable4KRequests: true, JellyseerrEnabled: true, JellyseerrShowReportButton: true }, userConfig: {}, t: key => key,
      escapeHtml: value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;'),
      cdn: { flagPng: code => `/flag/${code}.png`, selfhst: file => `/cdn/${file}` }, toast() {}, icon: () => '', IconName: {},
      session: { getEpoch: () => 0, isCurrent: () => true, onUserChange() {} },
      core: { ui: { injectCss: (id, text) => { css(id).textContent = text; }, isTvLayout: () => false }, api: { plugin: async () => ({ results: [] }), fetch: async () => ({ Items: [] }) } },
      helpers: { hydrateAvatarImages() {} },
      requestManager: { fetchWithRetry: async () => ({ json: async () => ({ rt: { criticsScore: 91, criticsRating: 'Fresh', url: 'https://www.rottentomatoes.com/m/matrix' } }) }) },
      jellyseerrAPI: { fetchMovieDetails: async id => ({ id: Number(id), title: `Movie ${id}`, overview: 'Plot', releaseDate: '1999-03-31', backdropPath: '/b.jpg', mediaInfo: window.mediaInfo }),
        followUpOptions: () => undefined, shouldShowAdvanced: () => false, resolveJellyseerrBaseUrl: () => 'https://seerr.test/base', fetchUserQuota: async () => null,
        requestMedia: async (...args) => { window.requests.push(args.slice(0, 4)); return { media: { status: 2, status4k: 3 } }; },
        fetchIssuesForMedia: async () => ({ results: [] }), reportIssue: async () => ({ id: 1 }) },
      jellyseerrUI: { isQuotaError: () => false, buildQuotaChip: () => null, addMainStyles() {} } };
  });
  await runScripts(page, [...sharedRuntime(), ...scripts]);
}

const modal = page => page.locator('.je-more-info-modal');
/** A closed modal or dialog fades first and is then removed by a timer. */
const gone = async (page, locator = modal(page)) => { await fastForward(page, 500); await expect(locator).toHaveCount(0); };

test('a discover card opens the styled modal, ratings fill in, and Back closes it without leaving the page', async ({ page }) => {
  await setup(page);
  const url = page.url();
  await page.locator('.discover-card').click();
  await expect(modal(page)).toHaveClass(/active/);
  await expect(modal(page).locator('h1.title')).toContainText('Movie 603');
  expect(await modal(page).evaluate(element => getComputedStyle(element).position)).toBe('fixed');
  await expect(modal(page).locator('.je-more-info-fact.rt')).toHaveAttribute('href', 'https://www.rottentomatoes.com/m/matrix');
  await expect(modal(page).locator('.je-more-info-fact.jellyseerr')).toHaveAttribute('href', 'https://seerr.test/base/movie/603');
  // The core icon library draws the button at the size its stylesheet gives Seerr buttons; More Info gives it 1.3rem up to 768 px.
  const icon = await modal(page).locator('.jellyseerr-request-button svg').first().evaluate(element => {
    const { width, height } = element.getBoundingClientRect();
    return { width, height, size: parseFloat(getComputedStyle(element).fontSize) };
  });
  const side = page.viewportSize().width <= 768 ? 1.3 * 16 : icon.size * 1.2;
  expect(icon.width).toBeCloseTo(side, 0);
  expect(icon.height).toBeCloseTo(side, 0);
  await page.goBack();
  await gone(page);
  expect(page.url()).toBe(url);
});

// The phone scrolls this engine in discovery-recommendations-rewrite.
test('the scroll engine waits under the modal, then fills a real buffer when it closes', { tag: '@desktop-only' }, async ({ page }) => {
  await setup(page);
  await page.locator('.discover-card').click();
  await expect(modal(page)).toHaveClass(/active/);
  await page.evaluate(() => {
    window.loads = 0;
    const list = document.querySelector('#feed .itemsContainer');
    window.scrollState = {};
    window.JellyfinEnhanced.seamlessScroll.setupInfiniteScroll(window.scrollState, '#feed', async () => {
      window.loads++;
      for (let index = 0; index < 4; index++) {
        const card = document.createElement('div');
        card.className = 'card';
        card.style.cssText = 'height:400px;margin:4px;background:#222';
        list.append(card);
      }
      return { pages: 1, rendered: 4 };
    }, () => window.loads < 60, () => false);
  });
  await fastForward(page, 1000);
  expect(await page.evaluate(() => window.loads)).toBe(0);
  await page.locator('.modal-close').click();
  await gone(page);
  await expect.poll(() => page.evaluate(() => window.loads)).toBeGreaterThan(1);
  await expect.poll(() => page.evaluate(() => document.querySelector('.je-scroll-sentinel').getBoundingClientRect().top - window.innerHeight >= Math.max(window.innerHeight * 3, 2400))).toBe(true);
  await fastForward(page, 1000);
  const settled = await page.evaluate(() => window.loads);
  await fastForward(page, 1000);
  expect(await page.evaluate(() => window.loads)).toBe(settled);
});
