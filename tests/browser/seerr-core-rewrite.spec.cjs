// Seerr core group (TypeScript rewrite): browser journeys through the emitted
// production scripts and the real core API client, with routed network only.
const { test, expect, openPage, runScripts, runScriptsRouted } = require('./helpers/shared-page.cjs');
const SCRIPTS = ['core/navigation', 'core/session', 'core/lifecycle', 'core/dom-observer', 'core/ui-kit', 'core/api-client',
  'jellyseerr/seerr-status', 'jellyseerr/request-manager', 'jellyseerr/api', 'jellyseerr/ui/ui-icons', 'jellyseerr/ui/ui-styles',
  'jellyseerr/ui/ui-popover', 'jellyseerr/ui/ui-badges', 'jellyseerr/ui/ui-cards', 'jellyseerr/ui/ui-buttons', 'jellyseerr/ui/ui-quota',
  'jellyseerr/ui/ui-results', 'jellyseerr/ui/ui-request-modals', 'jellyseerr/ui/ui-season-modal', 'jellyseerr/modal'].map(name => `${name}.js`);

/** Seerr's answer about an account that is linked, and may request what is named here. */
const account = (...kinds) => ({ active: true, userFound: true, reason: 'linked', canRequest: Object.fromEntries(['movie', 'tv', 'movie4k', 'tv4k'].map(kind => [kind, kinds.includes(kind)])) });

/** A page with the Seerr core group on the real client; `given` maps Seerr proxy paths to JSON or a handler. The account may request everything unless it says otherwise. */
async function setup(page, given = {}) {
  const answers = { '/user-status': account('movie', 'tv', 'movie4k', 'tv4k'), ...given };
  const errors = []; const posts = [];
  page.on('pageerror', error => errors.push(error.message));
  // Jellyfin's card geometry is not part of the group: a fixed card box stands in for it.
  await openPage(page, '<div id="row"><div class="itemsContainer"></div></div>', { head: '<style>.jellyseerr-card{width:220px;display:inline-block}.cardScalable{position:relative;height:330px}'
    + '.cardImageContainer{position:absolute;inset:0}</style>' });
  await page.evaluate(() => {
    const { origin } = location;
    window.identity = { user: 'user-a', token: 'token-a' };
    window.seen = [];
    const strings = { jellyseerr_btn_request: 'Request', jellyseerr_btn_requested: 'Requested',
      jellyseerr_modal_request: 'Request', jellyseerr_modal_cancel: 'Cancel',
      jellyseerr_quota_label_tv: 'Series', jellyseerr_quota_usage: '{label}: {used} of {limit} used' };
    window.JellyfinEnhanced = { pluginConfig: { JellyseerrEnabled: true }, helpers: { trackUsage() {} },
      cdn: { url: () => `${origin}/none.png`, selfhst: () => `${origin}/seerr.svg` },
      t: (key, params = {}) => Object.entries(params).reduce((text, [k, v]) => text.replace(`{${k}}`, String(v)), strings[key] || key) };
    window.ApiClient = { getCurrentUserId: () => window.identity.user, accessToken: () => window.identity.token, serverId: () => 'server-one',
      serverAddress: () => origin, getUrl: p => `${origin}${p}` };
    document.addEventListener('jellyseerr-media-requested', e => window.seen.push(e.detail));
  });
  // canopy K1b: shared modules (client/shared-modules.json) whose providers these fixtures do not load
  await runScriptsRouted(page, ['shared', ...SCRIPTS], () => page.route('**/JellyfinEnhanced/jellyseerr/**', async route => {
    const url = new URL(route.request().url());
    const key = url.pathname.replace('/JellyfinEnhanced/jellyseerr', '');
    if (route.request().method() === 'POST') posts.push({ path: key, body: route.request().postDataJSON() });
    const answer = answers[`${route.request().method()} ${key}`] ?? answers[key];
    if (typeof answer === 'function') return answer(route);
    return route.fulfill({ json: answer ?? {} });
  }));
  return { errors, posts };
}
async function card(page, more = {}) {
  await page.evaluate(more => {
    const card = window.JellyfinEnhanced.jellyseerrUI.createJellyseerrCard({ id: 603, mediaType: 'movie', title: 'The Matrix', overview: 'Neo', ...more }, true, true);
    document.querySelector('#row .itemsContainer').append(card);
  }, more);
  await page.locator('.jellyseerr-card .cardScalable').hover();
  await expect(page.locator('.jellyseerr-overview .jellyseerr-request-button')).toBeVisible();
  return page.locator('.jellyseerr-overview .jellyseerr-request-button');
}
const held = () => { let release; const promise = new Promise(resolve => { release = resolve; }); return { promise, release }; };

test('a card request is sent once through the real client and shown as requested', async ({ page }) => {
  const gate = held();
  const { errors, posts } = await setup(page, { '/overrideRule': [], 'POST /request': async route => { await gate.promise; await route.fulfill({ status: 201, json: { id: 9 } }); } });
  const button = await card(page);
  await button.click(); await button.click({ force: true });
  await expect(button).toBeDisabled();
  gate.release();
  await expect(button).toHaveText('Requested');
  // The button says so with the press; the request and its answer follow.
  await expect.poll(() => posts).toEqual([{ path: '/request', body: { mediaType: 'movie', mediaId: 603 } }]);
  await expect.poll(() => page.evaluate(() => window.seen)).toEqual([{ tmdbId: '603', mediaType: 'movie', is4k: false }]);
  expect(errors).toEqual([]);
});

// What a script adds to a page stands at its end, and the search page is longer than the screen.
test('how far a download has come stands above the button under the pointer, however long the page is', async ({ page }) => {
  await setup(page, { '/overrideRule': [] });
  await page.evaluate(() => { document.body.append(Object.assign(document.createElement('div'), { style: 'height: 3000px' })); });
  const button = await card(page, { mediaInfo: { status: 3, downloadStatus: [{ title: 'The Matrix 1080p', status: 'downloading', size: 8, sizeLeft: 2 }] } });
  await button.hover();
  const progress = page.locator('.jellyseerr-hover-popover.show');
  await expect(progress).toContainText('75%');
  // It slides to its place in 0.12 seconds: measured where it comes to rest.
  await progress.evaluate(element => Promise.all(element.getAnimations().map(slide => slide.finished)));
  const [small, pressed, screen] = [await progress.boundingBox(), await button.boundingBox(), page.viewportSize()];
  expect(small.y + small.height, 'above the pointer').toBeLessThan(pressed.y + pressed.height / 2);
  expect(small.y, 'not above the screen').toBeGreaterThan(0);
  expect(small.x + small.width, 'not beside it').toBeLessThan(screen.width);
});

// The dialog's phone size is flows "modal fits viewport". Firefox: its only run of the season dialog.
test('the season modal requests the chosen season with its quota shown, then closes', { tag: '@desktop-only' }, async ({ page }) => {
  const { errors, posts } = await setup(page, {
    '/settings/partial-requests': { partialRequestsEnabled: true, enableSpecialEpisodes: false },
    '/tv/42': { id: 42, name: 'Show', externalIds: { tvdbId: 5 },
      seasons: [{ seasonNumber: 1, name: 'Season 1', episodeCount: 3, airDate: '2020-01-01' }, { seasonNumber: 2, name: 'Season 2', episodeCount: 4, airDate: '2021-01-01' }],
      mediaInfo: { seasons: [{ seasonNumber: 1, status: 3 }] } },
    '/quota': { tv: { limit: 5, used: 1, remaining: 4 } },
    '/overrideRule': [],
    'POST /request': { id: 1 }
  });
  await page.evaluate(() => window.JellyfinEnhanced.jellyseerrUI.showSeasonSelectionModal(42, 'tv', 'Show'));
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.jellyseerr-quota-chip')).toHaveText('Series: 1 of 5 used');
  await expect(dialog.locator('.jellyseerr-season-checkbox[data-season-number="1"]')).toBeDisabled();
  await dialog.locator('.jellyseerr-season-checkbox[data-season-number="2"]').check();
  await dialog.getByRole('button', { name: 'Request', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // (The window closes with the press; the request follows.)
  await expect.poll(() => posts).toEqual([{ path: '/request', body: { mediaType: 'tv', mediaId: 42, seasons: [2] } }]);
  expect(errors).toEqual([]);
});

// Each fade a passing card starts makes the browser sort the whole page into layers again (a grid holds hundreds of cards).
for (const [who, kinds, fourK, late] of [['', ['movie', 'tv', 'movie4k', 'tv4k'], false, false], [', nor for an account that may not request in 4K', ['movie', 'tv'], false, false],
  [', nor as Seerr says only then that 4K is refused', ['movie', 'tv'], false, true], [', nor as the 4K arrow goes', ['movie', 'tv'], true, true]]) {
  test(`a card under the pointer shows its shade and overview without starting a fade${who}`, { tag: '@desktop-only' }, async ({ page }) => {
    const gate = held();
    if (!late) gate.release();
    await setup(page, { '/overrideRule': [], '/user-status': async route => { await gate.promise; await route.fulfill({ json: account(...kinds) }); } });
    // Jellyfin's own rules for the shade.
    await page.addStyleTag({ content: '.cardOverlayContainer{position:absolute;inset:0;opacity:0;transition:opacity .2s}.card-hoverable:hover .cardOverlayContainer{opacity:1}' });
    await page.evaluate(fourK => {
      window.JellyfinEnhanced.pluginConfig.JellyseerrEnable4KRequests = fourK;
      window.fades = []; document.addEventListener('transitionrun', event => { window.fades.push(`${event.target.className} ${event.propertyName}`); });
    }, fourK);
    await card(page);
    const arrow = page.locator('.jellyseerr-overview .jellyseerr-split-arrow');
    if (late) await expect(arrow).toHaveCount(fourK ? 1 : 0);
    gate.release();
    // (The question that is on its way is shared: this is its answer.)
    await page.evaluate(() => window.JellyfinEnhanced.jellyseerrAPI.checkUserStatus());
    await expect(arrow).toHaveCount(0);
    await expect(page.locator('.jellyseerr-card .cardOverlayContainer')).toHaveCSS('opacity', '1');
    await page.mouse.move(0, 0);
    await expect(page.locator('.jellyseerr-overview')).toHaveCount(0);
    await expect(page.locator('.jellyseerr-card .cardOverlayContainer')).toHaveCSS('opacity', '0');
    expect(await page.evaluate(() => window.fades)).toEqual([]);
  });
}

// Jellyfin builds the round button (play) of a phone's card, measures the page and only then gives the button its look, with a fade for
// each of the fourteen things that change, in every card of the list. The phone did nothing else until all had ended, and Seerr's
// answer, which comes while the list is built, was drawn after them.
test('the cards that Jellyfin finds get their play button without a fade, and a press on it still fades', async ({ page }) => {
  await setup(page);
  // Jellyfin's own rules for the button (emby-button.scss, card.scss, the theme).
  await page.addStyleTag({ content: '.paper-icon-button-light{background:transparent;border:0;border-radius:50%;transition:.2s}.cardOverlayButton{color:#ccc;padding:.75em}'
    + '.paper-icon-button-light:active:not(:disabled){color:#00a4dc;background-color:#00a4dc33}' });
  await page.evaluate(() => { document.querySelector('#row').outerHTML = '<div id="searchPage"><div class="searchFields"><div class="inputContainer"><input id="searchTextInput"></div></div></div>'; });
  await runScripts(page, ['jellyseerr/jellyseerr.js']);
  const fades = await page.evaluate(() => {
    window.JellyfinEnhanced.initializeJellyseerrScript();
    document.querySelector('#searchPage').insertAdjacentHTML('beforeend', `<div class="searchResults"><div class="verticalSection">${
      '<div class="card" data-type="Movie"><button class="cardOverlayButton cardOverlayButton-br itemAction">more</button></div>'.repeat(3)}</div></div>`);
    const buttons = [...document.querySelectorAll('.cardOverlayButton')];
    buttons.forEach(button => button.getBoundingClientRect());
    buttons.forEach(button => button.classList.add('paper-icon-button-light'));
    return document.getAnimations().map(fade => fade.transitionProperty);
  });
  expect(fades).toEqual([]);
  const button = page.locator('.cardOverlayButton').first();
  await button.evaluate(node => { window.fades = []; node.addEventListener('transitionrun', event => { window.fades.push(event.propertyName); }); });
  await expect(button).toHaveCSS('border-top-width', '0px');
  await button.hover();
  await page.mouse.down();
  await expect.poll(() => page.evaluate(() => window.fades)).toEqual(['color']);
  await page.mouse.up();
});
