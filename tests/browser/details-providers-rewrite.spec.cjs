// Details-providers rewrite: a real-browser journey over the production emitted
// scripts with an intercepted local fixture (no Jellyfin host, no network).
const { test, expect, openPage, runScripts, sharedRuntime } = require('./helpers/shared-page.cjs');
const { controlTime, fastForward } = require('./helpers/fast-forward.cjs');
const SCRIPTS = ['enhanced/itemdetails/features-details-media-info.js', 'enhanced/itemdetails/features-release-dates.js', 'enhanced/itemdetails/features-details-page.js',
  'elsewhere/reviews.js', 'awards/awards.js', 'others/letterboxd-links.js', 'extras/colored-ratings.js'];
const PAGE = `
  <div id="itemDetailPage" class="page libraryPage itemDetailPage">
    <div class="itemMiscInfo itemMiscInfo-primary"><div class="mediaInfoItem">2024</div><div class="mediaInfoItem mediaInfoOfficialRating">DE-16</div></div>
    <select class="selectSource"></select>
    <div class="detailSectionContent"><div class="itemExternalLinks"><a class="button-link" href="https://www.imdb.com/title/tt1">IMDb</a></div></div>
    <div class="tagline"></div>
  </div>`;

async function setup(page) {
  await openPage(page, PAGE, { hash: '#!/details?id=one' });
  await controlTime(page);
  await page.evaluate(() => {
    const views = []; window.calls = []; window.saved = []; window.reviews = [];
    window.items = { one: { Id: 'one', Type: 'Movie', Name: 'One', ProviderIds: { Tmdb: '1', Imdb: 'tt1' }, MediaSources: [{ Id: 'src' }] },
      two: { Id: 'two', Type: 'Movie', Name: 'Two', ProviderIds: { Tmdb: '2', Imdb: 'tt2' } } };
    const lookup = id => Promise.resolve(window.items[id] ?? null);
    const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    window.ApiClient = { getCurrentUserId: () => 'user-a', serverId: () => 'server', accessToken: () => 'token',
      getUrl: p => `${location.origin}${p.startsWith('/') ? '' : '/'}${p}`, getItem: (_u, id) => lookup(id),
      getCurrentUser: async () => ({ Id: 'user-a', Policy: { IsAdministrator: false } }) };
    window.JellyfinEnhanced = {
      internals: {}, currentSettings: { showWatchProgress: true, showFileSizes: true }, pluginConfig: { ShowUserReviews: true, ShowAwards: true, LetterboxdEnabled: true, ShowLetterboxdLinkAsText: true, ColoredRatingsEnabled: true },
      session: { getEpoch: () => 0, isCurrent: () => true, onUserChange() {} },
      t: (key, params) => params ? `${key} ${Object.values(params).join(' ')}` : key, escapeHtml, toast() {}, icon: () => '★', IconName: { STAR: 'star' },
      cdn: { url: (source, file) => `${location.origin}/cdn/${source}/${file}`, selfhst: p => `${location.origin}/cdn/${p}` },
      saveUserSettings: async (file, doc) => { window.saved.push([file, JSON.parse(JSON.stringify(doc))]); },
      helpers: {
        getItemCached: id => lookup(id), addCSS(id, css) { const s = document.createElement('style'); s.id = id; s.textContent = css; document.head.appendChild(s); },
        debounce: (fn, wait) => { let timer; return () => { clearTimeout(timer); timer = setTimeout(fn, wait); }; },
        createObserver: (_name, fn, target, config) => { const o = new MutationObserver(fn); o.observe(target, config); return o; },
        onViewPage: fn => { views.push(fn); return () => {}; }, onNavigate: () => () => {},
        createExternalLink: (href, options = {}) => { const a = document.createElement('a'); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; if (options.className) a.className = options.className; if (options.title) a.title = options.title; if (options.text) a.textContent = options.text; return a; }
      },
      core: { navigation: { onViewPage: fn => views.push(fn), onNavigate() {} },
        api: { manager: { clearCacheMatching() {} }, fetch: async url => { window.calls.push(url); return { results: [] }; },
          plugin: async (p, options) => {
            window.calls.push(`${options?.method || 'GET'} ${p}`);
            if (p.startsWith('/item-stats/')) return { size: 3 * 1073741824, progress: 25, totalPlaybackTicks: 1, totalRuntimeTicks: 4 };
            if (p.startsWith('/awards/')) return { Found: true, Confirmed: true, Wins: 1, Nominations: 2, Awards: [{ Name: `Academy Award for ${p}`, Result: 'Won', Year: 2024 }] };
            if (p.startsWith('/reviews/')) {
              if (options?.method === 'POST') { window.reviews = [{ userId: 'user-a', userName: 'Me', ...options.body }]; return {}; }
              return { reviews: window.reviews };
            }
            return {};
          } } }
    };
    window.showView = () => views.forEach(fn => fn('itemDetailPage', document.getElementById('itemDetailPage'), location.hash, null, { target: document.getElementById('itemDetailPage'), detail: { params: { id: new URLSearchParams(location.hash.split('?')[1]).get('id') } } }));
  });
  await runScripts(page, [...sharedRuntime(), ...SCRIPTS]);
  await page.evaluate(() => {
    const JE = window.JellyfinEnhanced;
    JE.initializeReviewsScript(); JE.initializeAwardsScript(); JE.initializeLetterboxdLinksScript(); JE.initializeColoredRatings();
  });
}

/** A shown details page is looked at a moment later by the scripts that let Jellyfin finish it first. */
const settled = page => fastForward(page, 200);

test('details page journey: chips, rating colour, Letterboxd, awards, a review written and read back', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(String(error)));
  await setup(page);
  await page.evaluate(() => { document.querySelector('.itemMiscInfo-primary').append(document.createElement('span')); window.showView(); });
  await settled(page);
  const row = page.locator('.itemMiscInfo-primary');
  await expect(row.locator('.mediaInfoItem-fileSize')).toHaveText(/3 GB/);
  await expect(row.locator('.mediaInfoItem-watchProgress')).toHaveText(/25%/);
  await row.locator('.mediaInfoItem-watchProgress').click();
  await expect.poll(() => page.evaluate(() => window.saved.at(-1)?.[1].watchProgressMode)).toBe('time');
  await expect(page.locator('.mediaInfoOfficialRating')).toHaveAttribute('rating', 'FSK-16');
  await expect(page.locator('a.letterboxd-link')).toHaveAttribute('href', 'https://letterboxd.com/imdb/tt1');
  await expect(page.locator('.je-awards-section .je-awards-stats')).toHaveText(/awards_wins_count 1/);
  const section = page.locator('.tmdb-reviews-section');
  await expect(section.locator('summary')).toContainText('reviews_title 0');
  await section.locator('summary').click();
  await section.locator('.je-review-write-btn').click();
  await section.locator('textarea').fill('A *fine* film');
  await section.locator('.je-review-submit-btn').click();
  await expect(page.locator('.je-user-review-card .tmdb-review-text em')).toHaveText('fine');
  expect(await page.evaluate(() => window.calls.filter(c => c.startsWith('POST')))).toEqual(['POST /reviews/movie/1']);
  await expect(page.locator('.je-review-write-btn')).toHaveCount(0);
  expect(errors).toEqual([]);
});

// The remote goes to the nearest control that has a size (Jellyfin's focusManager). Chromium gives what a closed section
// holds one, although nobody sees it: the focus cannot go there, and the remote stood still above every closed section.
test('on a TV a closed section holds nothing the remote could be sent to', { tag: '@chromium-only' }, async ({ page }) => {
  await setup(page);
  await page.evaluate(() => { document.documentElement.classList.add('layout-tv'); window.showView(); });
  const sized = section => page.locator(section).evaluate(details => [...details.querySelectorAll('button, a, input, select, textarea, .focusable')]
    .filter(control => control.localName !== 'summary' && control.offsetWidth + control.offsetHeight > 0).map(control => control.className));
  await expect(page.locator('.tmdb-reviews-section .je-review-btn')).toHaveCount(1);
  await expect(page.locator('.je-awards-section summary')).toBeVisible();
  for (const section of ['.tmdb-reviews-section', '.je-awards-section']) expect(await sized(section), section).toEqual([]);
  await page.locator('.tmdb-reviews-section > summary').click();
  expect((await sized('.tmdb-reviews-section')).join(' ')).toContain('je-review-btn');
});
