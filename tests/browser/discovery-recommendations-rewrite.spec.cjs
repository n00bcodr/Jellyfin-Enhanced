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
  if (p.includes('/discover/tv') && feed.few) return { totalPages: 1, results: pageOf(url, 1000, 'tv').results.slice(0, 2) };
  if (p.includes('/discover/tv')) return pageOf(url, 1000, 'tv');
  if (p.includes('/discover/trending')) return pageOf(url, 5000, url.searchParams.get('page') % 2 ? 'movie' : 'tv');
  if (p.includes('/discover/')) return pageOf(url, 3000, 'movie');
  return null;
}
// While `holding` is set, feed pages after the first are not answered yet (`release` answers them): a test can then
// see a feed that has re-read only its first page, however fast the engine would go on filling its read-ahead buffer.
// `few`: Seerr has only two series for a row.
const feed = { holding: false, held: [], few: false };
async function release() {
  feed.holding = false;
  for (const route of feed.held.splice(0)) await route.fulfill({ contentType: 'application/json', body: JSON.stringify(answer(new URL(route.request().url()))) }).catch(() => {});
}
async function boot(page) {
  feed.holding = feed.few = false;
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

// Jellyfin gives a row its pair of arrows for a mouse, and shows and switches it off by these widths (elements/emby-scrollbuttons,
// lib/scroller); it then moves the row by itself, which JE's own arrow and the fade beside it do not follow.
test('a row of two titles has nothing to scroll for Jellyfin, and a row with Jellyfin\'s arrows has no second one', async ({ page }) => {
  await boot(page);
  feed.few = true;
  await page.addStyleTag({ content: '.emby-scroller{padding:0 3.3%}.scrollSlider{display:block}' });
  const mouse = await page.evaluate(() => { document.documentElement.dir = 'ltr'; window.JellyfinEnhanced.recommendationsPage.showPage(); return matchMedia('(hover: hover)').matches; });
  const look = title => page.locator('.je-recommendations-section', { hasText: title }).evaluate(section => {
    const row = section.querySelector('.emby-scroller'), slider = section.querySelector('.scrollSlider'), heading = section.querySelector('h2').parentElement;
    const inside = box => parseFloat(getComputedStyle(box).paddingLeft) + parseFloat(getComputedStyle(box).paddingRight);
    const start = section.querySelector('.card').getBoundingClientRect().left - heading.getBoundingClientRect().left - parseFloat(getComputedStyle(heading).paddingLeft);
    return {
      scrolls: Math.max(slider.offsetWidth, slider.scrollWidth) > row.offsetWidth - inside(row) - inside(slider) + 20, underItsHeading: start >= 0 && start <= 5,
      arrow: getComputedStyle(section.querySelector('.je-scroll-btn.right')).display !== 'none', fade: getComputedStyle(row).maskImage !== 'none',
    };
  });
  await expect.poll(() => look('recommendations_popular_tv').catch(() => null)).toEqual({ scrolls: false, underItsHeading: true, arrow: false, fade: false });
  await expect.poll(() => look('recommendations_trending')).toEqual({ scrolls: true, underItsHeading: true, arrow: mouse, fade: mouse });
  // The second pair is one that a style of the server hides: the row is not left without an arrow then.
  await page.locator('.je-recommendations-section .emby-scroller').evaluateAll(all => all.slice(0, 2).forEach((row, index) => {
    row.insertAdjacentHTML('beforebegin', `<div class="emby-scrollbuttons" style="${index ? 'display:none' : 'height:24px'}"></div>`);
  }));
  await expect.poll(() => look('recommendations_trending')).toEqual({ scrolls: true, underItsHeading: true, arrow: false, fade: false });
  expect(await look('recommendations_popular_movies')).toEqual({ scrolls: true, underItsHeading: true, arrow: mouse, fade: mouse });
});

// Jellyfin's styles for a row come with its row element, which a page opened by its address or a reload has not loaded.
// (The arrows are shown here in a browser without a mouse, too: they stand at the same place.)
for (const [opened, styles] of [['by a reload', ''], ['from another page', '.emby-scroller-container,.cardBox{position:relative}']]) {
  test(`the page opened ${opened}: JE's arrow stands at the middle of its row's pictures and moves that row`, async ({ page }) => {
    await boot(page);
    await page.addStyleTag({ content: `${styles}.scrollSlider{display:block}.cardScalable{height:120px}.je-scroll-btn.show{display:flex!important;opacity:1!important}` });
    await page.evaluate(() => { window.JellyfinEnhanced.recommendationsPage.showPage(); });
    const tiles = page.locator('.je-recommendations-section:has(.je-tile-image)');
    await expect(tiles).toHaveCount(2);
    const aside = () => tiles.evaluateAll(rows => rows.map(row => {
      const middle = box => { const { top, height } = box.getBoundingClientRect(); return top + height / 2; };
      return Math.abs(Math.round(middle(row.querySelector('.je-scroll-btn.right.show')) - middle(row.querySelector('.cardScalable'))));
    }));
    await expect.poll(() => aside().catch(() => null)).toEqual([0, 0]);
    await tiles.last().locator('.je-scroll-btn.right').click();
    await expect.poll(() => tiles.evaluateAll(rows => rows.map(row => row.querySelector('.emby-scroller').scrollLeft > 100))).toEqual([false, true]);
  });
}

// Hidden Content's button on a Seerr card leaves the card where it is, without a width. Jellyfin counts in cards of the first
// one's width and does not notice one that goes. The shipped cards; Jellyfin's row and arrows as they are for a mouse
// (elements/emby-scroller, lib/scroller, elements/emby-scrollbuttons).
const hiding = { tag: '@desktop-only' };
async function rowOfCards(page, arrows = true) {
  await boot(page);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addStyleTag({ content: '.emby-scroller{overflow:hidden}.scrollSlider{display:block!important}.card{margin:0}.cardScalable{height:200px}.je-scroll-btn.show{display:flex!important}' });
  await page.evaluate(() => { window.JellyfinEnhanced.pluginConfig.JellyseerrEnabled = true; });
  await runScriptsRouted(page, ['shared', ...['ui-icons', 'ui-styles', 'ui-popover', 'ui-badges', 'ui-cards'].map(name => `jellyseerr/ui/${name}.js`)], () => {});
  await page.evaluate(() => {
    const JE = window.JellyfinEnhanced, hidden = new Set(), changed = () => window.dispatchEvent(new CustomEvent('je-hidden-content-changed'));
    document.documentElement.dir = 'ltr';
    JE.jellyseerrAPI.resolveJellyseerrBaseUrl = () => '';
    JE.hiddenContent = {
      getSettings: () => ({ enabled: true }), isHiddenByTmdbId: id => hidden.has(id), filterJellyseerrResults: items => items.filter(({ id }) => !hidden.has(id)),
      confirmAndHide({ tmdbId }, done) { hidden.add(tmdbId); changed(); done(); },
    };
    window.showAgain = () => { hidden.clear(); changed(); };
    window.setUpRow = () => {
      const row = document.querySelector('.je-recommendations-section .emby-scroller'), strip = row.firstElementChild;
      let at = 0, size = 0;
      const button = side => row.previousElementSibling.querySelector(`[data-direction=${side}]`);
      row.getScrollEventName = () => 'scrollanimate';
      row.getScrollPosition = () => at;
      row.scrollToPosition = to => {
        const end = Math.max(size - strip.clientWidth, 0);
        at = Math.min(Math.max(to, 0), end);
        strip.style.transform = `translateX(${-Math.round(at)}px)`;
        for (const side of ['left', 'right']) button(side).classList.toggle('hide', size <= row.offsetWidth + 20);
        button('left').disabled = at <= 0;
        button('right').disabled = at >= end;
      };
      row.scroller = { reload() { size = Math.max(strip.offsetWidth, strip.scrollWidth); row.scrollToPosition(at); } };
      row.insertAdjacentHTML('beforebegin', `<div class="emby-scrollbuttons">${['left', 'right'].map(side => `<button type="button" data-direction="${side}" class="emby-scrollbuttons-button">${side}</button>`).join('')}</div>`);
      for (const side of ['left', 'right']) button(side).addEventListener('click', () => {
        const items = [...strip.children], width = items[0].offsetWidth;
        const first = Math.max(Math.floor(at / width) - 1, 0), last = Math.floor((at + row.offsetWidth) / width);
        if (side === 'right') row.scrollToPosition(last * (items[last] || items[last - 1]).offsetWidth);
        else row.scrollToPosition((first - Math.floor(row.offsetWidth / items[first].offsetWidth) + 1) * items[first].offsetWidth);
      });
      row.scroller.reload();
    };
    JE.recommendationsPage.showPage();
  });
  const section = page.locator('.je-recommendations-section').first(), cards = section.locator('.jellyseerr-card');
  await expect(cards).toHaveCount(20);
  if (arrows) await page.evaluate(() => window.setUpRow());
  return {
    errors, section, cards, arrow: side => section.locator(`.emby-scrollbuttons-button[data-direction="${side}"]`),
    async hide(index) { await cards.nth(index).hover({ position: { x: 20, y: 20 } }); await cards.nth(index).locator('.je-hide-btn').click(); await expect(cards.nth(index)).toBeHidden(); },
    /** The number of the first title that can be seen whole, and of the last. */
    seen: () => section.evaluate(box => {
      const { left, right } = box.querySelector('.emby-scroller').getBoundingClientRect();
      const whole = [...box.querySelectorAll('.jellyseerr-card')].map((card, index) => ({ index, at: card.getBoundingClientRect() })).filter(({ at }) => at.width && at.left >= left - 1 && at.right <= right + 1);
      return [whole[0].index, whole.at(-1).index];
    }),
  };
}

test('a hidden title does not stop the arrows of its row: they lead on from the last title that can be seen, and back', hiding, async ({ page }) => {
  const { errors, cards, arrow, hide, seen } = await rowOfCards(page);
  const order = () => cards.evaluateAll(all => all.map(card => card.dataset.tmdbId ?? card.querySelector('[data-tmdb-id]')?.dataset.tmdbId));
  const before = await order();
  await hide(0);
  const [first, last] = await seen();
  expect(first).toBe(1);
  await arrow('right').click();
  await expect.poll(seen, 'the first title is hidden').toEqual([last + 1, expect.any(Number)]);
  await arrow('left').click();
  await expect.poll(seen).toEqual([first, last]);
  await hide(last + 1);
  await arrow('right').click();
  await expect.poll(seen, 'the title that was cut off at the edge is hidden').toEqual([last + 2, expect.any(Number)]);
  while (await arrow('right').isEnabled()) await arrow('right').click();
  expect((await seen())[1]).toBe(19);
  expect(errors).toEqual([]);
  await page.evaluate(() => window.showAgain());
  await expect(cards.first()).toHaveCSS('display', 'inline-block');
  expect(await order()).toEqual(before);
});

test('titles are hidden until the rest fits: the arrows of the row go, and come back with the titles', hiding, async ({ page }) => {
  const { cards, arrow, hide } = await rowOfCards(page);
  const fit = await page.evaluate(() => Math.floor(document.querySelector('.je-recommendations-section .emby-scroller').offsetWidth / document.querySelector('.jellyseerr-card').offsetWidth));
  await cards.evaluateAll((all, count) => all.slice(count).forEach(card => card.remove()), fit + 1);
  await page.evaluate(() => document.querySelector('.je-recommendations-section .emby-scroller').scroller.reload());
  await expect(arrow('right')).not.toHaveClass(/hide/);
  await hide(1);
  await expect(arrow('right')).toHaveClass(/hide/);
  await page.evaluate(() => window.showAgain());
  await expect(arrow('right')).not.toHaveClass(/hide/);
});

test('without Jellyfin\'s arrows JE\'s own stays at the middle of the pictures when the first title is hidden, and goes when the rest fits', hiding, async ({ page }) => {
  const { section, cards, hide } = await rowOfCards(page, false), arrow = section.locator('.je-scroll-btn.right');
  await expect(arrow).toHaveClass(/show/);
  await hide(0);
  const aside = () => section.evaluate(box => {
    const middle = part => { const { top, height } = part.getBoundingClientRect(); return top + height / 2; };
    return Math.abs(Math.round(middle(box.querySelector('.je-scroll-btn.right')) - middle(box.querySelectorAll('.cardScalable')[1])));
  });
  await expect.poll(aside).toBeLessThan(2);
  await cards.evaluateAll(all => all.slice(2).forEach(card => { card.querySelector('.je-hide-btn').click(); }));
  await expect(arrow).not.toHaveClass(/show/);
});

// Upstream 6b8c9218: themes such as ElegantFin make the details page's .detailSection a four-column grid, and a discovery
// section placed in it (section-chassis.ts appends it there) sat in the first column only, its cards in a quarter of the page.
// One standard grid rule; the page itself runs in all three above.
test('the first picture of a row stands under its heading, also when Jellyfin\'s Home was not opened before, in both reading directions', async ({ page }) => {
  await boot(page);
  // Of Jellyfin's styles only what is there from the start. Its rule for the first card of a row comes with Home.
  await page.addStyleTag({ content: '.card{margin:0}.cardBox{margin:0.6em;height:200px}a.more{display:inline-flex}' });
  await page.evaluate(() => {
    const ui = window.JellyfinEnhanced.jellyseerrUI, bare = ui.createJellyseerrCard;
    ui.createJellyseerrCard = item => { const card = bare(item); card.append(Object.assign(document.createElement('div'), { className: 'cardBox' })); return card; };
    document.documentElement.dir = 'ltr';
    window.JellyfinEnhanced.recommendationsPage.showPage();
  });
  await expect(page.locator('.je-recommendations-section')).toHaveCount(9);
  await expect.poll(() => page.locator('.je-recommendations-section:not(:has(.cardBox))').count()).toBe(0);
  /** How far the first picture stands from where the words of its heading begin, row by row. */
  const off = () => page.evaluate(() => [...document.querySelectorAll('.je-recommendations-section')].map(row => {
    const words = document.createRange(), side = document.documentElement.dir === 'rtl' ? 'right' : 'left';
    words.selectNodeContents(row.querySelector('h2'));
    return Math.round(Math.abs(row.querySelector('.cardBox').getBoundingClientRect()[side] - words.getBoundingClientRect()[side]));
  }));
  expect(await off()).toEqual(Array(9).fill(0));
  await page.evaluate(() => { document.documentElement.dir = 'rtl'; });
  expect(await off()).toEqual(Array(9).fill(0));
  await page.locator('#je-recommendations-page a.sectionTitleTextButton').first().click();
  const first = page.locator('#je-recommendations-category-page .card').first();
  await expect(first).toBeVisible();
  expect(await first.evaluate(card => card.getBoundingClientRect().right - card.firstElementChild.getBoundingClientRect().right), 'and the first of a list at its edge').toBeCloseTo(0, 1);
});

// Plain CSS, the same in every engine; the page itself runs in all three above.
test('the tabs of Recommendations and the sort of its list pages have no ground of the browser\'s own, also when Jellyfin\'s Home was not opened before', { tag: '@chromium-only' }, async ({ page }) => {
  // Jellyfin's rule for that comes with the tabs of its Home. Its colour for the words, a light one, is there from the start.
  await boot(page);
  await page.evaluate(() => { window.JellyfinEnhanced.recommendationsPage.showPage(); });
  const NONE = 'rgba(0, 0, 0, 0)', others = page.locator('.je-reco-tools .jellyseerr-filter-btn:not(.emby-tab-button-active)');
  await expect(others).toHaveCount(2);
  for (const other of await others.all()) await expect(other).toHaveCSS('background-color', NONE);
  await expect(page.locator('.je-reco-tools .jellyseerr-filter-btn.emby-tab-button-active')).not.toHaveCSS('background-color', NONE);
  await expect(page.locator('.je-reco-tools .jellyseerr-filters-btn')).not.toHaveCSS('background-color', NONE);
  await page.locator('#je-recommendations-page a.sectionTitleTextButton').first().click();
  await expect(page.locator('#je-recommendations-category-page .jellyseerr-sort-btn').first()).toHaveCSS('background-color', NONE);
});

test('on a TV the posters, the tiles and their empty places are as wide as Jellyfin\'s there, also when its Home was not opened before', { tag: '@chromium-only' }, async ({ page }) => {
  await boot(page);
  // Jellyfin's own widths (components/cardbuilder/card.scss), there from the start. Its list element, which names a list on a TV, comes with Home.
  await page.addStyleTag({ content: `.card{margin:0}.overflowPortraitCard{width:10.41vw}.overflowBackdropCard{width:18.7vw}.portraitCard{width:12.5%}
    .itemsContainer-tv>.overflowPortraitCard{width:15.6vw}.itemsContainer-tv>.overflowBackdropCard{width:23.5vw}.itemsContainer-tv>.portraitCard{width:20%}` });
  const layout = name => page.evaluate(now => { document.documentElement.className = `layout-${now}`; }, name);
  /** The widths of the cards that `cards` finds, each once: in hundredths of the window, or of the list they are in. */
  const widths = (cards, ofList = false) => page.evaluate(([sel, inList]) => [...new Set([...document.querySelectorAll(sel)].filter(card => card.offsetWidth).map(card => {
    const list = getComputedStyle(card.parentElement), whole = inList ? card.parentElement.clientWidth - parseFloat(list.paddingLeft) - parseFloat(list.paddingRight) : innerWidth;
    return Math.round(card.getBoundingClientRect().width / whole * 1000) / 10;
  }))], [cards, ofList]);
  await layout('tv');
  const held = [];
  await page.route('**/discover/**', route => { held.push(route); });
  await page.evaluate(() => { window.JellyfinEnhanced.recommendationsPage.showPage(); });
  await expect.poll(() => widths('.je-skeleton-row .card'), 'the empty places of the posters and of the tiles').toEqual([15.6, 23.5]);
  await page.unroute('**/discover/**');
  for (const route of held) await route.fulfill({ contentType: 'application/json', body: JSON.stringify(answer(new URL(route.request().url()))) });
  await expect(page.locator('.je-recommendations-section')).toHaveCount(9);
  expect(await widths('.je-recommendations-section .overflowPortraitCard'), 'the posters').toEqual([15.6]);
  expect(await widths('.je-recommendations-tile'), 'the tiles').toEqual([23.5]);
  // A category's list is made once and used again: it follows the layout it is opened in.
  const more = page.locator('#je-recommendations-page a.sectionTitleTextButton').first(), poster = '#je-recommendations-category-page .card';
  await more.click();
  await expect.poll(() => widths(poster, true), 'the posters of a category').toEqual([20]);
  await page.locator('#je-recommendations-category-back').click();
  await layout('desktop');
  await more.click();
  await expect.poll(() => widths(poster, true), 'and off the TV').toEqual([12.5]);
});

// Plain CSS, the same in every engine; the page itself runs in all three above.
test('the empty places stand where the pictures of the rows come, posters and flat tiles, so that nothing moves', { tag: '@chromium-only' }, async ({ page }) => {
  await boot(page);
  // Jellyfin's own styles for a row of cards and its heading, with and without a link (card.scss, librarybrowser.scss).
  await page.addStyleTag({ content: `.itemsContainer{display:flex}.card{display:block;margin:0;height:auto;flex-shrink:0}.overflowPortraitCard{width:12vw}.overflowBackdropCard{width:20vw}
    .cardBox{margin:0.6em}.cardBox-bottompadded{margin-bottom:1.8em}.cardPadder-overflowPortrait{padding-bottom:150%}.cardPadder-overflowBackdrop{padding-bottom:56.25%}
    .cardScalable{position:relative}.cardContent{position:absolute;top:0;right:0;bottom:0;left:0}
    div:not(.sectionTitleContainer-cards)>.sectionTitle-cards{margin:0;padding-top:0.5em;padding-bottom:0.2em}
    .sectionTitleTextButton{display:inline-flex}.sectionTitleTextButton>.sectionTitle{margin:0 0 0.35em}` });
  const held = [];
  await page.route('**/discover/**', route => { held.push(route); });
  await page.evaluate(() => {
    window.JellyfinEnhanced.jellyseerrUI.createJellyseerrCard = () => Object.assign(document.createElement('div'), { className: 'card', innerHTML: `<div class="cardBox cardBox-bottompadded">
      <div class="cardScalable"><div class="cardPadder cardPadder-overflowPortrait"></div></div><div style="height:3.2em">Its name and its year</div></div>` });
    window.JellyfinEnhanced.recommendationsPage.showPage();
  });
  /** Where the first picture of each row is, in both reading directions: from the left, from the top, and its size. */
  const pictures = rows => page.evaluate(sel => ['ltr', 'rtl'].flatMap(dir => {
    document.documentElement.dir = dir;
    return [...document.querySelectorAll(sel)].map(row => {
      const { x, y, width, height } = row.querySelector('.cardScalable').getBoundingClientRect();
      return [dir, row.querySelector('h2').textContent, ...[x, y + scrollY, width, height].map(Math.round)].join(' ');
    });
  }), rows);
  await expect(page.locator('.je-skeleton-row')).toHaveCount(9);
  const places = await pictures('.je-skeleton-row');
  await page.unroute('**/discover/**');
  for (const route of held) await route.fulfill({ contentType: 'application/json', body: JSON.stringify(answer(new URL(route.request().url()))) });
  await expect(page.locator('.je-recommendations-section')).toHaveCount(9);
  expect(places).toEqual(await pictures('.je-recommendations-section'));
});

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
