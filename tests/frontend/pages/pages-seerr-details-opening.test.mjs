import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, jsonResponse, plain } from '../helpers/harness.mjs';
import { deferred, moreInfoHarness, movie, show } from '../helpers/seerr-details.mjs';
import { checkWindow } from '../helpers/window-keys.mjs';

// More Info from a card: the window is there with the click, on what the card shows, and its details fill it.
const card = (extra = {}) => ({ id: 603, mediaType: 'movie', title: 'The Matrix', releaseDate: '1999-03-30', posterPath: '/p.jpg', overview: 'The card synopsis', backdropPath: '/b.jpg', mediaInfo: { status: 3 }, ...extra });
const text = (h, selector) => h.modal.querySelector(selector)?.textContent.replace(/\s+/g, ' ').trim();

test('a card opens More Info in the same task, with its poster, title, year and state', t => {
  const h = moreInfoHarness(t, { details: () => new Promise(() => {}) });
  void h.P.open(603, 'movie', card());
  assert.ok(h.modal, 'no window until Seerr answers');
  assert.equal(text(h, 'h1.title'), 'The Matrix (1999)');
  assert.match(h.modal.querySelector('.header-poster img').src, /\/w500\/p\.jpg$/);
  assert.match(h.modal.querySelector('.header-poster img').style.backgroundImage, /w400\/p\.jpg/);
  const { width, height, style } = h.modal.querySelector('.header-poster img');
  assert.deepEqual([width / height, style.height], [2 / 3, 'auto'], 'as high as a poster before its picture is there, also in Chromium 80, which has no aspect-ratio but knows these two');
  assert.notEqual(text(h, '[data-mount="je-status-chip"]'), '');
  assert.equal(h.modal.getAttribute('aria-busy'), 'true');
  // What only the details know is not said to be missing, and what a Spoiler Guard may have hidden since is not shown.
  assert.doesNotMatch(h.modal.textContent, /N\/A|The card synopsis/);
  assert.doesNotMatch(h.modal.innerHTML, /b\.jpg/);
  // Requesting waits for the details: the card can be older than someone's request.
  assert.equal(h.modal.querySelector('[data-mount="je-actions"] button'), null);
});

test('the details fill the window that is open: the same element, poster and history entry', async t => {
  const details = deferred();
  const h = moreInfoHarness(t, { details: () => details.promise });
  const entries = h.window.history.length;
  const opening = h.P.open(603, 'movie', card());
  const { modal } = h, poster = modal.querySelector('.header-poster img');
  details.resolve(movie(603, { title: 'The Matrix', releaseDate: '1999-03-30', posterPath: '/p.jpg', overview: 'The whole plot', runtime: 136, credits: { cast: [{ name: 'Keanu Reeves' }] } }));
  await opening;
  assert.equal(h.modal, modal);
  assert.equal(modal.querySelector('.header-poster img'), poster);
  assert.equal(modal.hasAttribute('aria-busy'), false);
  assert.match(modal.textContent, /The whole plot/);
  assert.match(modal.textContent, /Keanu Reeves/);
  assert.equal(modal.querySelectorAll('.modal-content').length, 1);
  assert.equal(h.window.history.length - entries, 1);
  // The details say nobody requested it: the card's older state goes, and the button is there.
  assert.equal(text(h, '[data-mount="je-status-chip"]'), '');
  modal.querySelector('[data-mount="je-actions"] .jellyseerr-request-button').click();
  await h.settle();
  assert.deepEqual(plain(h.requests.map(args => args.slice(0, 2))), [[603, 'movie']]);
});

test('a show opens from its card and gets its seasons, and a collection button that came with the details works', async t => {
  const h = moreInfoHarness(t, { details: async (id, type) => (type === 'tv' ? show(id) : movie(id, { collection: { id: 9, name: 'Trilogy' } })) });
  await h.P.open(1399, 'tv', { id: 1399, mediaType: 'tv', name: 'Show 1399', firstAirDate: '2011-04-17' });
  assert.equal(h.modal.querySelectorAll('.season-card').length, 2);
  await h.P.open(603, 'movie', card());
  h.modal.querySelector('.je-collection-card-button').click();
  assert.deepEqual(h.collections, [[9, 'Trilogy']]);
});

for (const [how, details] of [['null', async () => null], ['not a title', async () => ({ message: 'hello', results: {} })], ['an error', async () => { throw new Error('down'); }]]) {
  test(`details that fail (${how}) are said, and the window goes`, async t => {
    const h = moreInfoHarness(t, { details });
    h.expectConsoleError(/jellyseerr_modal_load_failed/);
    if (how === 'an error') { h.expectConsoleError(/Failed to fetch movie details/); h.expectConsoleError(/Error opening more info modal/); }
    let back = 0;
    h.window.history.back = () => { back++; };
    await h.P.open(603, 'movie', card());
    assert.equal(h.errors.length, 1);
    assert.equal(back, 1);
  });
}

test('a title that cannot be read says why: Seerr did not answer, with the log for an administrator, or the reason of a refusal', async t => {
  const failure = (status, message) => Object.assign(new Error('failed'), { status, responseJSON: { error: true, code: 'x', message } });
  for (const [isAdmin, error, said] of [
    [false, failure(502, "Can't reach Seerr. Check the JE log."), 'discovery_load_failed'],
    [true, failure(502, "Can't reach Seerr. Check the JE log."), 'discovery_load_failed seerr_reason_in_log'],
    [false, failure(403, 'Not <b>allowed</b> for you.'), 'Not &lt;b&gt;allowed&lt;/b&gt; for you.'],
    [false, new Error('offline'), 'discovery_load_failed'],
    // Jellyfin itself refuses the sign-in (ended on another device, password changed, user disabled): Seerr was not asked.
    [false, Object.assign(new Error('HTTP 401'), { status: 401 }), 'error_signed_out'],
    [true, Object.assign(new Error('HTTP 401'), { status: 401 }), 'error_signed_out'],
    // Seerr refuses JE's key.
    [false, failure(401, 'Seerr rejected the API key.'), 'discovery_load_failed'],
  ]) {
    const h = moreInfoHarness(t, { details: async () => { throw error; }, je: { helpers: { hydrateAvatarImages() {}, isAdmin: () => isAdmin } } });
    for (const line of [/jellyseerr_modal_load_failed/, /Failed to fetch movie details/, /Error opening more info modal/]) h.expectConsoleError(line);
    await h.P.open(603, 'movie');
    assert.deepEqual(h.errors, [said]);
  }
});

test('a window closed, replaced or left by its user is not filled by its late details', async t => {
  for (const leave of ['close', 'replace', 'user']) {
    const details = deferred();
    const h = moreInfoHarness(t, { details: id => (id === 603 ? details.promise : Promise.resolve(movie(id))) });
    const opening = h.P.open(603, 'movie', card());
    const { modal } = h;
    if (leave === 'close') h.P.close();
    else if (leave === 'replace') await h.P.open(7, 'movie', card({ id: 7, title: 'Seven' }));
    else h.switchUser();
    details.resolve(movie(603, { overview: 'The whole plot' }));
    await opening;
    assert.doesNotMatch(modal.textContent, /The whole plot/, leave);
    if (leave === 'replace') assert.equal(h.modal.dataset.tmdbId, '7');
    assert.deepEqual(h.errors, []);
  }
});

test('what is known of another title opens nothing early', async t => {
  const h = moreInfoHarness(t);
  const opening = h.P.open(603, 'movie', card({ id: 604 }));
  assert.equal(h.modal, null);
  await opening;
  assert.equal(h.modal.dataset.tmdbId, '603');
});

test('on a TV the remote waits on the window and goes to Request with the details, never to Close', async t => {
  const details = deferred();
  const h = moreInfoHarness(t, { details: () => details.promise, je: { core: { ui: { injectCss() {}, isTvLayout: () => true }, api: { plugin: async () => ({ results: [] }), fetch: async () => ({ Items: [] }) } } } });
  const opening = h.P.open(603, 'movie', card({ mediaInfo: null }));
  h.clock.run(60);
  assert.equal(h.document.activeElement, h.modal);
  details.resolve(movie(603));
  await opening;
  assert.ok(h.document.activeElement.classList.contains('jellyseerr-request-button'));
});

test('More Info opens as a dialog that has the keyboard, holds it, and gives it back', async t => {
  const h = moreInfoHarness(t, { html: '<a href="#" id="opener">Mock Odyssey</a>', je: { core: { api: { plugin: async () => ({ results: [] }), fetch: async () => ({ Items: [] }) } } } });
  h.load('core/ui-kit.js');
  h.window.Element.prototype.getClientRects = () => [{}]; // jsdom lays nothing out
  h.window.history.back = () => h.window.dispatchEvent(new h.window.PopStateEvent('popstate'));
  const opener = h.document.getElementById('opener');
  const { back } = await checkWindow(h, { opener, open: async () => { await h.P.open(603, 'movie'); h.clock.run(60); },
    find: () => (h.modal && !h.modal._isClosing ? h.modal : null) });
  back();
});

test('More Info takes its name from the title and keeps the keyboard when the details replace what stood there', async t => {
  const details = deferred();
  const h = moreInfoHarness(t, { details: () => details.promise });
  const opening = h.P.open(603, 'movie', card({ mediaInfo: null }));
  h.clock.run(60);
  assert.equal(h.document.activeElement, h.modal, 'the window has the focus at once');
  assert.match(h.modal.getAttribute('aria-label'), /^The Matrix/);
  const link = h.document.createElement('a'); link.href = '#'; h.modal.querySelector('.modal-content').append(link); link.focus();
  details.resolve(movie(603));
  await opening;
  assert.equal(h.document.activeElement, h.modal, 'not the page behind it');
});

// Over the real Seerr client: it used to answer null for every failure, so More Info never learned why.
for (const [type, open] of [['movie', h => h.P.open(603, 'movie', card())], ['tv', h => h.P.open(1399, 'tv', { id: 1399, mediaType: 'tv', name: 'Show 1399' })]]) {
  test(`the reason of a failed read reaches the page through the Seerr client (${type})`, async t => {
    for (const [answer, said] of [
      [() => new Response('', { status: 401 }), 'error_signed_out'],
      [() => jsonResponse({ message: 'Not allowed for you.' }, 403), 'Not allowed for you.'],
      [() => jsonResponse({ message: "Can't reach Seerr." }, 502), 'discovery_load_failed'],
    ]) {
      const client = createHarness({ JE: { pluginConfig: {}, t: key => key, helpers: {} }, fetch: async () => answer() });
      t.after(() => client.close());
      for (const file of ['core/navigation.js', 'core/session.js', 'core/api-client.js', 'jellyseerr/seerr-status.js', 'jellyseerr/request-manager.js', 'jellyseerr/api.js']) client.load(file);
      Object.assign(client.JE.core.api.manager.CONFIG.retry, { baseDelayMs: 0, jitterFactor: 0 });
      const { fetchMovieDetails, fetchTvShowDetails } = client.JE.jellyseerrAPI;
      const h = moreInfoHarness(t, { api: { fetchMovieDetails, fetchTvShowDetails } });
      for (const line of [/jellyseerr_modal_load_failed/, /Failed to fetch (movie|tv) details/, /Error opening more info modal/]) h.expectConsoleError(line);
      await open(h);
      assert.deepEqual(plain(h.errors), [said]);
    }
  });
}
