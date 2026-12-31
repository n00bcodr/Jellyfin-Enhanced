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
      jellyseerrAPI: { fetchMovieDetails: async id => ({ id: Number(id), title: `Movie ${id}`, overview: 'Plot', releaseDate: '1999-03-31', backdropPath: '/b.jpg', mediaInfo: window.mediaInfo, ...window.moreOfMovie }),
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

for (const dir of ['ltr', 'rtl']) test(`the icon of a release date stands apart from its date on a page written ${dir}`, async ({ page }) => {
  await setup(page);
  await page.addStyleTag({ content: '.je-msym-rounded { width: 1em; overflow: hidden; }' }); // as core's settings-panel/ui-styles.ts has it
  await page.evaluate(dir => {
    document.documentElement.dir = dir;
    // The name of the row as people read it: the long key in its place, one word, leaves the date no room in a wide font (DejaVu).
    const { t } = window.JellyfinEnhanced;
    window.JellyfinEnhanced.t = key => (key === 'jellyseerr_modal_release_date' ? 'Release date' : t(key));
    window.moreOfMovie = { releases: { results: [{ iso_3166_1: 'US', release_dates: [{ type: 3, release_date: '2026-07-17T00:00:00.000Z' }] }] } };
  }, dir);
  await page.locator('.discover-card').click();
  const icon = modal(page).locator('.je-more-info-release-icon');
  await expect(icon).toHaveCount(1);
  expect(await icon.evaluate(element => {
    const date = document.createRange();
    date.selectNodeContents(element.nextSibling);
    const [a, b] = [element.getBoundingClientRect(), date.getClientRects()[0]]; // (its first line)
    return document.documentElement.dir === 'rtl' ? a.left - b.right : b.left - a.right;
  })).toBeCloseTo(6, 0);
});

// German has one long word for "Release date", which no browser breaks.
test('a release date stands whole beside its icon, however long the name of its row is', async ({ page }) => {
  await setup(page);
  await page.addStyleTag({ content: '.je-msym-rounded { width: 1em; overflow: hidden; }' }); // as core's settings-panel/ui-styles.ts has it
  await page.evaluate(() => {
    const { t } = window.JellyfinEnhanced;
    window.JellyfinEnhanced.t = key => (key === 'jellyseerr_modal_release_date' ? 'Veröffentlichungsdatum' : t(key));
    window.moreOfMovie = { releases: { results: [{ iso_3166_1: 'US', release_dates: [{ type: 3, release_date: '2026-09-17T00:00:00.000Z' }, { type: 4, release_date: '2026-11-27T00:00:00.000Z' }] }] } };
  });
  await page.locator('.discover-card').click();
  const icons = modal(page).locator('.je-more-info-release-icon');
  await expect(icons).toHaveCount(2);
  expect(await icons.evaluateAll(all => all.map(icon => {
    const date = document.createRange();
    date.selectNodeContents(icon.nextSibling);
    const { top, bottom } = icon.getBoundingClientRect(), lines = [...date.getClientRects()];
    return `${date} in ${lines.length} line(s), ${lines[0].top < bottom && lines[0].bottom > top ? 'beside' : 'under'} its icon`;
  }))).toEqual(['September 17, 2026', 'November 27, 2026'].map(date => `${date} in 1 line(s), beside its icon`));
});

test('TV focus follows Request into the confirmation dialog without a pointer', { tag: '@desktop-only' }, async ({ page }) => {
  await setup(page);
  await page.evaluate(() => {
    document.documentElement.classList.add('layout-tv');
    window.JellyfinEnhanced.core.ui.isTvLayout = () => true;
  });
  await page.locator('.discover-card').click();
  await fastForward(page, 100);
  const action = modal(page).locator('.jellyseerr-request-button').first();
  await expect(action).toBeFocused();
  await expect(action).toHaveCSS('box-shadow', /inset/);

  // Open the real shared dialog without sending a request to Seerr.
  await page.evaluate(() => window.JellyfinEnhanced.jellyseerrModal.create({
    title: 'Movie 603', bodyHtml: '', buttonText: 'Request', onSave() {}
  }).show());
  await fastForward(page, 300);
  const cancel = page.locator('.jellyseerr-modal-button-secondary');
  const request = page.locator('.jellyseerr-modal-button-primary');
  await expect(cancel).toBeFocused();
  await expect(cancel).toHaveCSS('box-shadow', /inset/);
  await expect(action).not.toHaveCSS('box-shadow', /inset/);
  await request.focus();
  await fastForward(page, 300);
  await expect(request).toHaveCSS('box-shadow', /inset/);
  await expect(cancel).not.toHaveCSS('box-shadow', /inset/);
});

// A television is no phone; its size is set here. A long overview makes the left side the longer one, a short one the facts.
for (const [width, height, count, side, sentences] of [[1280, 720, 40, 'short', 1], [1280, 720, 12, 'long', 150], [1920, 1080, 40, 'long', 150]]) test(`Read More pressed with the remote stays in the picture at ${width}x${height}, with ${count} studios beside a ${side} overview`, { tag: '@desktop-only' }, async ({ page }) => {
  await page.setViewportSize({ width, height });
  await setup(page);
  await page.evaluate(([count, sentences]) => {
    document.documentElement.classList.add('layout-tv');
    window.JellyfinEnhanced.core.ui.isTvLayout = () => true;
    window.moreOfMovie = { overview: 'Somebody goes on a journey and meets everybody there is to meet. '.repeat(sentences), productionCompanies: Array.from({ length: count }, (_, index) => ({ name: `Studio ${index + 1}` })) };
  }, [count, sentences]);
  await page.locator('.discover-card').click();
  const button = modal(page).locator('.je-more-info-studios-toggle');
  await expect(button).toHaveCount(1);
  // The window gives the remote its first action in a moment.
  await fastForward(page, 100);
  await expect(modal(page).locator('.jellyseerr-request-button').first()).toBeFocused();
  await button.focus();
  for (const open of ['true', 'false']) {
    await page.keyboard.press('Enter');
    await expect(button).toHaveAttribute('aria-expanded', open);
    await expect(button).toBeFocused();
    expect(await button.evaluate(element => {
      const { left, top, width, height, bottom } = element.getBoundingClientRect(), box = document.querySelector('.je-more-info-modal .modal-content').getBoundingClientRect(), on = document.elementFromPoint(left + width / 2, top + height / 2) === element;
      return on ? 'in the picture' : `from ${Math.round(top)} to ${Math.round(bottom)} px, where the picture goes from ${Math.round(box.top)} to ${Math.round(box.bottom)}`;
    })).toBe('in the picture');
  }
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
