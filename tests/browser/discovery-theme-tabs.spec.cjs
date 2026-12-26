// The All / Movies / Series tabs of the Seerr discovery sections and the Recommendations page under a
// community theme's rules, in a real browser's cascade (jsdom does not resolve one). The theme's rule is
// copied verbatim and comes after JE's stylesheet, as jellyfin-web puts the server's custom CSS in the body (upstream b84c45dd).
const { test, expect, openPage, runScripts } = require('./helpers/shared-page.cjs');

// Zesty (stpnwf/ZestyTheme theme.css): "hides trailer tab", unscoped, so every third tab button anywhere.
const ZESTY = 'button.emby-tab-button:nth-child(3) { display: none; }';
// JellyFlix (prayag17/JellyFlix default.css): a bar in ::after, shown on the chosen tab and on hover.
const JELLYFLIX = `.emby-tab-button.emby-tab-button-active::after { transform: scale(1); }
.emby-tab-button::after { content: ""; width: calc(100% - 2em); position: absolute; height: 4px; background: #e50914; border-radius: 10px; transform: scaleX(0); transition: 0.2s; left: 1em; bottom: 0.75em; }`;

// The cascade of plain rules, the same in every engine; discovery-recommendations-rewrite runs these buttons in all three.
test('All, Movies and Series all show under a theme that hides every third tab button (Zesty)', { tag: '@chromium-only' }, async ({ page }) => {
  await openPage(page, `<div class="jellyseerr-discovery-header" id="section"></div><div class="je-reco-tools" id="page"></div><style>${ZESTY}</style>`);
  await page.evaluate(() => { window.JellyfinEnhanced = { t: key => key, pluginConfig: {} }; });
  // (Here discovery-filter-utils.js bundles the discovery stylesheet and the filter panel: upstream's separate scripts.)
  await runScripts(page, ['jellyseerr/seamless-scroll.js', 'jellyseerr/discovery/discovery-entry.js', 'jellyseerr/discovery/discovery-filter-utils.js']);
  await page.evaluate(() => {
    for (const id of ['section', 'page']) {
      document.getElementById(id).append(window.JellyfinEnhanced.discoveryFilter.createFilterControl(`theme-${id}`, () => {}));
    }
  });
  for (const id of ['section', 'page']) {
    const tabs = page.locator(`#${id} .jellyseerr-discovery-filter > .jellyseerr-filter-btn`);
    await expect(tabs).toHaveCount(3);
    // (The theme's rule does match Series: it is the group's third button.)
    expect(await tabs.nth(2).evaluate(tab => tab.matches('button.emby-tab-button:nth-child(3)'))).toBe(true);
    for (const mode of ['mixed', 'movies', 'tv']) await expect(page.locator(`#${id} .jellyseerr-filter-btn[data-mode="${mode}"]`)).toBeVisible();
  }
});

// As above.
test('the Recommendations Filters pill, filled while a filter is set, takes no chosen-tab bar through its words (JellyFlix)', { tag: '@chromium-only' }, async ({ page }) => {
  await openPage(page, `<div class="je-reco-tools" id="bar"></div><style>${JELLYFLIX}</style>`);
  await page.evaluate(() => { window.JellyfinEnhanced = { t: key => key, pluginConfig: {} }; });
  await runScripts(page, ['core/ui-kit.js', 'jellyseerr/seamless-scroll.js', 'jellyseerr/discovery/discovery-entry.js', 'jellyseerr/discovery/discovery-filter-utils.js', 'jellyseerr/recommendations/recommendations-styles.js']);
  await page.evaluate(() => {
    const JE = window.JellyfinEnhanced, bar = document.getElementById('bar');
    // The page's own CSS, which recommendations-init.js injects as the page's modules load.
    JE.internals.recommendationsPage.injectTileStyles();
    JE.discoveryFilter.setFilters('theme-recommendations', { score: ['7', ''] });
    bar.append(JE.discoveryFilter.createFiltersButton(bar, 'theme-recommendations', 'feed', () => {}, { place: () => document.body }));
  });
  const pill = page.locator('#bar .jellyseerr-filters-btn');
  await expect(pill).toHaveAttribute('data-on', '');
  await expect(pill).toHaveClass(/emby-tab-button-active/);
  // The theme's rule does reach it (its bar is shown at full width), and draws nothing.
  const after = await pill.evaluate(button => { const style = getComputedStyle(button, '::after'); return { transform: style.transform, image: style.backgroundImage, colour: style.backgroundColor }; });
  expect(after).toEqual({ transform: 'matrix(1, 0, 0, 1, 0, 0)', image: 'none', colour: 'rgba(0, 0, 0, 0)' });
});
