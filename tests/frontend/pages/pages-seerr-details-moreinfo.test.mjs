import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { plain } from '../helpers/harness.mjs';
import { deferred, moreInfoHarness, movie, realRequests, show, strictEscape } from '../helpers/seerr-details.mjs';
import { pressEnter } from '../helpers/window-keys.mjs';
import { liveFixture } from '../helpers/live.mjs';

// The real eight more-info scripts over stubbed Seerr facades: what reaches the page,
// which account and title a write belongs to, and what is left when the modal goes.
const ATTACK = '"><i data-pwned="1"></i><img src=x onerror=alert(1) x="';
const available = { status: 5, jellyfinMediaId: 'lib-1' };
/** The value of a row of the facts panel. */
const fact = (root, label) => [...root.querySelectorAll('.je-more-info-stat-row')].find(row => row.querySelector('.je-more-info-stat-label').textContent === label)?.querySelector('.je-more-info-stat-value');

test('every field of a reply reaches the page as text, in movies and in shows', async t => {
  const hostile = {
    id: 7, title: ATTACK, name: ATTACK, tagline: ATTACK, overview: ATTACK, status: ATTACK, posterPath: `/${ATTACK}`, backdropPath: `/${ATTACK}`,
    jeYear: ATTACK, originalLanguage: ATTACK, episodeRunTime: [ATTACK], runtime: ATTACK, budget: ATTACK, revenue: ATTACK,
    collection: { id: ATTACK, name: ATTACK, backdropPath: `/${ATTACK}` }, genres: [{ name: ATTACK }], keywords: [{ name: ATTACK }], createdBy: [{ name: ATTACK }],
    productionCountries: [{ name: ATTACK, iso_3166_1: ATTACK }], productionCompanies: Array.from({ length: 5 }, () => ({ name: ATTACK })),
    spokenLanguages: [{ iso_639_1: ATTACK, english_name: ATTACK }], releaseDate: ATTACK, firstAirDate: ATTACK, lastAirDate: ATTACK,
    releases: { results: [{ iso_3166_1: ATTACK.toUpperCase(), release_dates: [{ type: 3, release_date: `2026-01-01${ATTACK}` }, { type: 4, release_date: ATTACK }] }] },
    watchProviders: [{ iso_3166_1: 'US', flatrate: [{ id: 1, name: ATTACK, logoPath: `/${ATTACK}` }] }],
    credits: { cast: [{ name: ATTACK, character: ATTACK, profilePath: `/${ATTACK}` }], crew: [{ job: 'Director', name: ATTACK }] },
    relatedVideos: [{ type: 'Trailer', site: 'YouTube', key: ATTACK, name: ATTACK, url: 'https://youtu.be/ok' }],
    seasons: [{ seasonNumber: 1, name: ATTACK, episodeCount: 1, overview: ATTACK, jeYear: ATTACK, posterPath: `/${ATTACK}` }]
  };
  const h = moreInfoHarness(t, { config: { ColoredRatingsEnabled: true } });
  h.JE.userConfig = { elsewhere: { Region: ATTACK } };
  for (const type of ['movie', 'tv']) {
    const host = h.document.createElement('div');
    host.innerHTML = h.internal.buildModalContent(hostile, type);
    assert.equal(host.querySelector('[data-pwned], [onerror]'), null, type);
    assert.equal(fact(host, 'jellyseerr_modal_studios').children[4].textContent, ATTACK);
    if (type === 'movie') assert.match(fact(host, 'jellyseerr_modal_release_date').firstElementChild.title, /DATA-PWNED/);
    assert.match(host.querySelector('h1.title').textContent, /data-pwned/);
  }
  const logos = h.document.createElement('div');
  logos.innerHTML = h.internal.buildRatingLogos({ rt: { criticsScore: ATTACK, url: ATTACK }, imdb: { criticsScore: ATTACK } }, { voteAverage: 5, voteCount: 1 }, 'movie', ATTACK);
  assert.equal(logos.querySelector('[data-pwned], [onerror]'), null);
});

test('a link from a reply opens only over the web', t => {
  const h = moreInfoHarness(t);
  const host = h.document.createElement('div');
  host.innerHTML = h.internal.buildTrailersSection({ relatedVideos: [
    { type: 'Trailer', site: 'YouTube', key: 'a', name: 'Bad', url: 'javascript:alert(1)' }, { type: 'Trailer', site: 'YouTube', key: 'b', name: 'Good', url: 'https://youtu.be/b' }
  ] });
  assert.deepEqual([...host.querySelectorAll('a.trailer-item')].map(link => link.getAttribute('href')), ['https://youtu.be/b']);
  host.innerHTML = h.internal.buildRatingLogos({ rt: { criticsScore: 80, url: 'javascript:alert(1)' }, imdb: { criticsScore: 8, url: 'data:text/html,x' } }, {}, 'movie', 1);
  assert.deepEqual([...host.querySelectorAll('a')].map(link => link.getAttribute('href')), ['https://www.rottentomatoes.com', 'https://www.imdb.com']);
  // Under the name of a site a link leads there and nowhere else, whatever Seerr was told.
  for (const url of ['https://elsewhere.test/m/film', 'https://rottentomatoes.com.elsewhere.test/', 'https://notrottentomatoes.com/']) {
    host.innerHTML = h.internal.buildRatingLogos({ rt: { criticsScore: 80, url } }, {}, 'movie', 1);
    assert.equal(host.querySelector('a').getAttribute('href'), 'https://www.rottentomatoes.com', url);
  }
});

for (const type of ['movie', 'tv']) test(`Rotten Tomatoes links to the ${type}'s own page once ratings arrive, and is absent until then`, async t => {
  const url = 'https://www.rottentomatoes.com/x';
  const ratings = deferred();
  // The TV endpoint answers with the RT record itself, the movie one with {rt, imdb}.
  const h = moreInfoHarness(t, { details: async id => (type === 'tv' ? show(id) : movie(id)), ratings: () => ratings.promise });
  await h.P.open(1, type);
  assert.equal(h.modal.querySelector('.je-more-info-fact.rt'), null);
  assert.equal(h.modal.querySelector('.je-more-info-media-facts a[href=""]'), null);
  ratings.resolve(type === 'tv' ? { criticsScore: 90, url } : { rt: { criticsScore: 90, url } });
  await h.settle();
  assert.equal(h.modal.querySelector('.je-more-info-fact.rt').getAttribute('href'), url);
  assert.equal(h.modal.querySelector('.je-more-info-rt').closest('a').getAttribute('href'), url);
});

test('a request answered after the modal moved on cannot draw the old title into the new one', async t => {
  const pending = deferred();
  const h = moreInfoHarness(t, { api: { requestMedia: () => pending.promise } });
  await h.P.open(1, 'movie');
  h.modal.querySelector('.jellyseerr-request-button').click();
  await h.P.open(2, 'movie');
  const replacement = h.modal;
  const before = replacement.querySelector('[data-mount="je-actions"]').innerHTML;
  const announced = [];
  h.document.addEventListener('jellyseerr-media-asked', ({ detail }) => announced.push([detail.tmdbId, detail.step, detail.status]));
  pending.resolve({ media: { status: 2 } });
  await h.settle();
  assert.equal(h.modal, replacement);
  assert.equal(replacement.dataset.tmdbId, '2');
  assert.equal(replacement.querySelector('[data-mount="je-actions"]').innerHTML, before);
  assert.equal(replacement.querySelector('[data-mount="je-status-chip"]').textContent, '');
  // The request did happen: other surfaces still hear of it.
  assert.deepEqual(announced, [['1', 'made', 2]]);
});

test('a film that Seerr has and Jellyfin has not says with the press that it is requested, and is asked for once', async t => {
  const pending = deferred();
  let sent = 0;
  const h = moreInfoHarness(t, { details: async id => movie(id, { mediaInfo: { status: 5 } }), api: { requestMedia: () => { sent++; return pending.promise; } } });
  await h.P.open(1, 'movie');
  const button = h.modal.querySelector('.jellyseerr-request-button');
  button.click(); button.click();
  assert.match(h.modal.querySelector('[data-mount="je-status-chip"]').textContent, /requested|processing/i);
  assert.equal(h.modal.querySelector('[data-mount="je-actions"] .jellyseerr-request-button:not([disabled])'), null);
  await h.settle();
  assert.equal(sent, 1);
});

test('the request button of the former account sends nothing once the host has another one, noticed or not', async t => {
  const h = moreInfoHarness(t);
  await h.P.open(1, 'movie');
  h.window.ApiClient.accessToken = () => 'other-token';
  h.modal.querySelector('.jellyseerr-request-button').click();
  await h.settle();
  assert.deepEqual(h.requests, []);
});

test('a request answered after an account change neither redraws nor announces', async t => {
  const pending = deferred();
  const h = moreInfoHarness(t, { api: { requestMedia: () => pending.promise } });
  await h.P.open(1, 'movie');
  h.modal.querySelector('.jellyseerr-request-button').click();
  const old = h.modal;
  const announced = [];
  h.document.addEventListener('jellyseerr-media-asked', ({ detail }) => announced.push(detail.step));
  const left = old.innerHTML;
  h.switchUser();
  pending.resolve({ media: { status: 2 } });
  await h.settle();
  assert.deepEqual(announced, ['undone'], 'the cards are what they were, and nobody hears that it went through');
  assert.deepEqual(h.errors, []);
  assert.equal(old.innerHTML, left, 'what goes away is not drawn again');
});

/** What is said of a movie that was not requested. */
const notRequested = reason => strictEscape(`jellyseerr_not_requested${reason && ` ${reason}`}`);

test('a refusal that comes after the window went on is said, and leaves the new title alone; a quota dialog waits for the same account', async t => {
  const pending = [deferred(), deferred()];
  let call = 0;
  const h = moreInfoHarness(t, { api: { requestMedia: () => pending[call++].promise }, ui: { isQuotaError: error => error.quota === true } });
  await h.P.open(1, 'movie');
  h.modal.querySelector('.jellyseerr-request-button').click();
  await h.P.open(2, 'movie');
  const second = h.modal.querySelector('.jellyseerr-request-button');
  pending[0].reject(Object.assign(new Error('x'), { responseJSON: { message: '<b>nope</b>', requestOutcome: 'rejected' } }));
  await h.settle();
  assert.deepEqual(h.errors, [notRequested('<b>nope</b>')]);
  assert.equal(h.modal.querySelector('.jellyseerr-request-button'), second);
  second.click();
  h.switchUser();
  pending[1].reject({ quota: true });
  await h.settle();
  assert.deepEqual(h.quotaDialogs, []);
  assert.equal(h.errors.length, 1);
});

for (const is4k of [false, true]) test(`More Info shows a movie as requested with the press, and as it was when Seerr refuses it (is4k=${is4k})`, async t => {
  const answer = deferred();
  const h = moreInfoHarness(t, { config: { JellyseerrEnable4KRequests: true }, api: { requestMedia: () => answer.promise } });
  await h.P.open(1, 'movie');
  const actions = () => h.modal.querySelector('[data-mount="je-actions"]').innerHTML;
  const before = actions();
  if (is4k) h.modal.querySelector('.jellyseerr-split-arrow').click();
  (is4k ? h.popup().querySelector('button') : h.modal.querySelector('.jellyseerr-split-main')).click();
  // No await: this is the frame of the press.
  assert.equal(h.modal.querySelector('.je-status-chip').textContent, is4k ? '4K jellyseerr_btn_requested' : 'jellyseerr_btn_requested');
  assert.equal(h.popup(), null);
  answer.reject(Object.assign(new Error('x'), { status: 409, responseJSON: { message: '<b>nope</b>', requestOutcome: 'rejected' } }));
  await h.settle();
  assert.equal(h.modal.querySelector('.je-status-chip'), null);
  assert.equal(actions(), before);
  assert.equal(h.errors.length, 1);
  assert.ok(h.errors[0].endsWith(' &lt;b&gt;nope&lt;/b&gt;'));
});

for (const is4k of [false, true]) test(`More Info says when a request's outcome is unknown and reads the title once, and names a refusal in the user's language (is4k=${is4k})`, async t => {
  const failures = [Object.assign(new Error('connection lost'), {}), Object.assign(new Error('x'), { status: 504, responseJSON: { message: 'timed out', requestOutcome: 'unknown' } }),
    Object.assign(new Error('x'), { status: 403, responseJSON: { code: 'no_request_permission', message: 'Server English', requestOutcome: 'not_sent' } })];
  let reads = 0;
  const h = moreInfoHarness(t, { config: { JellyseerrEnable4KRequests: is4k }, details: async id => { reads++; return movie(id); }, api: { requestMedia: async () => { throw failures.shift(); } } });
  await h.P.open(1, 'movie');
  const seen = [];
  for (let press = 0; press < 3; press++) {
    if (is4k) h.modal.querySelector('.jellyseerr-split-arrow').click();
    (is4k ? h.popup().querySelector('button') : h.modal.querySelector('.jellyseerr-request-button')).click();
    await h.settle();
    seen.push(reads);
  }
  const name = is4k ? 'Movie 1 (4K)' : 'Movie 1';
  const unknown = `${name}: Request status unknown. Check Seerr before requesting again.`;
  assert.deepEqual(h.errors, [unknown, unknown, notRequested('jellyseerr_err_no_request_permission')]);
  assert.deepEqual(seen, [2, 3, 3], 'an unknown outcome is looked up, a refusal is not');
});

/** More Info for an account that may request what is named; `answer` gives Seerr's word on it. What can be pressed: its words, an arrow by its title. */
function withRights(t, may, { answer, ...options } = {}) {
  const status = { active: true, userFound: true, canRequest: Object.fromEntries(['movie', 'tv', 'movie4k', 'tv4k'].map(kind => [kind, may.includes(kind)])) };
  const h = moreInfoHarness(t, options);
  h.JE.core.api.fetch = async url => (String(url).endsWith('/user-status') ? (await answer, status) : {});
  realRequests(h, async () => ({ id: 7 }));
  return Object.assign(h, { offers: () => [...h.modal.querySelectorAll('[data-mount="je-actions"] button')].map(button => (button.querySelector('span')?.textContent || button.title).replace('jellyseerr_btn_', '')) });
}

test('More Info offers what the account may ask Seerr for, films, series and 4K each by a right of its own', async t => {
  const left = { mediaInfo: { status: 4, seasons: [{ seasonNumber: 1, status: 5 }] } }, all = { mediaInfo: { status: 3, seasons: [{ seasonNumber: 1, status: 3 }, { seasonNumber: 2, status: 3 }] } };
  for (const [may, type, fourK, extra, expected] of [
    [[], 'movie', false, {}, []], [[], 'movie', true, {}, []], [[], 'tv', false, {}, []], [[], 'tv', true, {}, []], [[], 'tv', true, left, []],
    [['movie'], 'movie', true, {}, ['request']], [['movie'], 'tv', false, {}, []], [['tv'], 'tv', true, {}, ['request']], [['tv'], 'movie', false, {}, []],
    [['tv'], 'tv', false, left, ['request_more']], [['tv'], 'tv', true, left, ['request_more']], [['tv', 'tv4k'], 'tv', true, left, ['request_more', 'request_4k']],
    [['movie4k'], 'movie', true, {}, ['request_4k']], [['movie4k'], 'movie', false, {}, []], [['tv4k'], 'tv', true, {}, ['request_4k']], [['tv4k'], 'tv', true, left, ['request_4k']], [['tv4k'], 'tv', false, {}, []],
    [['tv4k'], 'tv', true, all, ['request_4k']], [['tv'], 'tv', true, all, []],
    // What the 4K copy is stays said beside a request that can be made.
    [['movie'], 'movie', true, { mediaInfo: { status: 1, status4k: 3 } }, ['request', 'request_4k']],
    [['movie', 'movie4k'], 'movie', true, {}, ['request', 'request_4k']],
  ]) {
    const h = withRights(t, may, { details: async (id, kind) => (kind === 'tv' ? show : movie)(id, extra), config: { JellyseerrEnable4KRequests: fourK, JellyseerrEnable4KTvRequests: fourK } });
    await h.P.open(1, type);
    await h.settle();
    assert.deepEqual(h.offers(), expected, JSON.stringify({ may, type, fourK, extra }));
    if (expected[0] !== 'request_4k') continue;
    h.modal.querySelector('.jellyseerr-request-button').click();
    await h.settle();
    if (type === 'tv') assert.equal(h.seasonPicks[0][4], true, 'the seasons in 4K');
    else assert.equal(h.modal.querySelector('.je-status-chip').textContent, '4K jellyseerr_btn_requested');
  }
});

test('More Info waits for nobody to say what the account may do, and takes no button away while somebody looks at it', async t => {
  const answer = deferred(), h = withRights(t, [], { answer: answer.promise });
  await h.P.open(1, 'movie');
  assert.deepEqual(h.offers(), ['request'], 'as long as nobody has said');
  answer.resolve();
  await h.settle();
  assert.deepEqual(h.offers(), ['request']);
  await h.P.open(2, 'movie');
  assert.deepEqual(h.offers(), []);
  // Known by now: the window that opens on its card keeps no place for a button that does not come.
  const reading = deferred();
  h.JE.jellyseerrAPI.fetchMovieDetails = () => reading.promise;
  const opening = h.P.open(3, 'movie', { ...movie(3), mediaType: 'movie' });
  assert.equal(h.modal.querySelector('[data-mount="je-actions"]').childElementCount, 0);
  reading.resolve(movie(3));
  await opening;
});

for (const known of [undefined, movie(1)]) test(`a request that Seerr takes while More Info loads the movie anew is shown there (${known ? 'opened from its card' : 'from a link'})`, async t => {
  const reads = [], sent = deferred();
  const h = moreInfoHarness(t, { details: () => reads[reads.push(deferred()) - 1].promise });
  realRequests(h, () => sent.promise);
  const offered = () => h.modal.querySelector('.jellyseerr-request-button');
  const first = h.P.open(1, 'movie');
  reads[0].resolve(movie(1));
  await first; await h.settle();
  offered().click();
  h.P.close();
  await h.settle();

  const again = h.P.open(1, 'movie', known);
  await h.settle();
  const before = reads.length;
  sent.resolve({ id: 7 });
  await h.settle();
  // With its card the window is there already, and has read the movie once more: the older answer comes last.
  assert.equal(reads.length, before + (known ? 1 : 0));
  if (known) reads.at(-1).resolve(movie(1, { mediaInfo: { status: 2 } }));
  await h.settle();
  reads[before - 1].resolve(movie(1));
  await again; await h.settle();
  assert.equal(offered(), null);
  assert.equal(h.modal.querySelector('.je-status-chip').textContent, 'jellyseerr_btn_requested');

  // What is asked for afterwards says itself how the movie stands: here somebody has deleted the request.
  h.modal.querySelector('.modal-refresh').click();
  reads.at(-1).resolve(movie(1));
  await h.settle();
  assert.equal(offered().disabled, false);
});

// (The second: Seerr has not heard yet that the movie was deleted in Jellyfin. It can be requested again.)
for (const [name, known] of [['', () => ({})], [' (deleted in Jellyfin, available for Seerr)', () => ({ mediaInfo: { status: 5 } })]]) test(`a request that Seerr takes while the movie is refreshed in More Info is shown there${name}`, async t => {
  const reads = [], sent = deferred();
  const h = moreInfoHarness(t, { details: () => reads[reads.push(deferred()) - 1].promise });
  realRequests(h, () => sent.promise);
  const first = h.P.open(1, 'movie');
  reads[0].resolve(movie(1, known()));
  await first; await h.settle();
  h.modal.querySelector('.jellyseerr-request-button').click();
  h.modal.querySelector('.modal-refresh').click();
  await h.settle();
  sent.resolve({ id: 7 });
  await h.settle();
  reads.at(-1).resolve(movie(1, known()));
  await h.settle();
  assert.equal(h.modal.querySelector('.jellyseerr-request-button'), null);
});

test('request icons come from the core icon library, in movies and shows', async t => {
  const h = moreInfoHarness(t, { details: async (id, type) => (type === 'tv' ? show(id) : movie(id)) });
  // The real library, over the fixture's stand-in.
  delete h.JE.jellyseerrUI.icons;
  h.load('jellyseerr/ui/ui-icons.js');
  // By the icon's geometry: serialising turns its self-closed path into an open and close tag.
  const shapeOf = root => root.querySelector('svg path').getAttribute('d');
  const host = h.document.createElement('div');
  host.innerHTML = h.JE.jellyseerrUI.icons.request;
  const request = shapeOf(host);
  await h.P.open(1, 'movie');
  const button = h.modal.querySelector('.jellyseerr-request-button');
  assert.equal(shapeOf(button), request);
  assert.equal(button.querySelector('.material-icons'), null);
  await h.P.open(2, 'tv');
  assert.equal(shapeOf(h.modal.querySelector('.jellyseerr-request-button')), request);
});

test('before the icon library has loaded, a request button still has its icon', async t => {
  const h = moreInfoHarness(t);
  delete h.JE.jellyseerrUI.icons;
  await h.P.open(1, 'movie');
  assert.equal(h.modal.querySelector('.jellyseerr-request-button .material-icons').textContent, 'download');
});

test('a quota rejection opens the dialog and returns the control to idle', async t => {
  const h = moreInfoHarness(t, { api: { requestMedia: async () => { throw { quota: true }; } }, ui: { isQuotaError: error => error.quota === true } });
  await h.P.open(1, 'movie');
  h.modal.querySelector('.jellyseerr-request-button').click();
  await h.settle();
  assert.equal(h.quotaDialogs.length, 1);
  assert.deepEqual(h.errors, [], 'the dialog says it');
  const button = h.modal.querySelector('.jellyseerr-request-button');
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, 'jellyseerr_btn_request');
});

for (const change of ['closed', 'replaced', 'redrawn', 'account']) test(`the 4K menu goes when the modal is ${change}, and takes its listener with it`, async t => {
  const h = moreInfoHarness(t, { config: { JellyseerrEnable4KRequests: true } });
  await h.P.open(1, 'movie');
  const removed = [];
  const remove = h.document.removeEventListener.bind(h.document);
  h.document.removeEventListener = (type, ...rest) => { removed.push(type); remove(type, ...rest); };
  h.modal.querySelector('.jellyseerr-split-arrow').click();
  const option = h.popup().querySelector('button');
  const modal = h.modal, request = modal.querySelector('.jellyseerr-split-main');
  if (change === 'closed') h.P.close();
  if (change === 'replaced') await h.P.open(2, 'movie');
  if (change === 'redrawn') h.internal.renderActions({ id: 1, title: 'x' }, 'movie', h.modal);
  if (change === 'account') {
    h.switchUser();
    assert.equal(modal._isClosing, true, 'the modal itself closes with its account');
    request.click();
  }
  assert.equal(h.popup(), null);
  assert.ok(removed.includes('click'));
  option.click();
  await h.settle();
  assert.deepEqual(h.requests, []);
});

for (const [kind, details] of [
  ['request', id => show(id)],
  ['Request More', id => show(id, { mediaInfo: { status: 4, jellyfinMediaId: 'lib' } })]
]) test(`the TV ${kind} 4K menu goes with its modal, and cannot open a picker afterwards`, async t => {
  const h = moreInfoHarness(t, { details: async id => details(id), config: { JellyseerrEnable4KTvRequests: true } });
  h.internal.checkForUnrequestedSeasons = async () => true;
  await h.P.open(1, 'tv');
  await h.settle();
  h.modal.querySelector('.jellyseerr-split-arrow').click();
  const option = h.popup().querySelector('button');
  assert.equal(option.textContent, 'jellyseerr_btn_request_4k');
  h.switchUser();
  assert.equal(h.popup(), null);
  option.click();
  assert.equal(h.seasonPicks.length, 0);
});

test('the 4K menu offers the title only while it can be requested, and closes on an outside click', async t => {
  const h = moreInfoHarness(t, { config: { JellyseerrEnable4KRequests: true }, details: async id => movie(id, { mediaInfo: { status: 1, status4k: 3 } }) });
  await h.P.open(1, 'movie');
  h.modal.querySelector('.jellyseerr-split-arrow').click();
  const option = h.popup().querySelector('button');
  assert.equal(option.disabled, true);
  assert.ok(option.classList.contains('je-4k-pending'));
  h.document.body.click();
  assert.equal(h.popup(), null);
});

test('a TV remote reaches the 4K menu, and Back closes the menu before the modal', async t => {
  let spent = 0, backs = 0;
  const h = moreInfoHarness(t, { config: { JellyseerrEnable4KRequests: true } });
  h.JE.core.ui.swallowTvBack = () => { spent++; };
  h.window.history.back = () => backs++;
  await h.P.open(1, 'movie');
  const arrow = h.modal.querySelector('.jellyseerr-split-arrow');
  arrow.focus();
  arrow.click();
  const option = h.popup().querySelector('button');
  assert.equal(h.document.activeElement, option);
  assert.ok(h.modal.contains(option), 'inside the modal, whose arrow keys consider only its own controls');
  const back = () => {
    const event = new h.window.KeyboardEvent('keydown', { key: 'Unidentified', keyCode: 461, bubbles: true, cancelable: true });
    h.document.activeElement.dispatchEvent(event);
    return event;
  };
  assert.equal(back().defaultPrevented, true);
  assert.equal(h.popup(), null);
  assert.equal(h.document.activeElement, arrow);
  assert.deepEqual([spent, backs], [1, 0]);
  back();
  assert.equal(backs, 1, 'the next Back closes the modal');
});

test('an OK held down on a title or on the arrow for 4K does not ask for the film', async t => {
  const h = moreInfoHarness(t, { config: { JellyseerrEnable4KRequests: true } });
  const key = (type, repeat = false) => { const event = new h.window.KeyboardEvent(type, { key: 'Enter', repeat, bubbles: true, cancelable: true }); h.document.activeElement.dispatchEvent(event); return event.defaultPrevented; };
  await h.P.open(1, 'movie');
  assert.equal(key('keydown', true), true);
  key('keyup');
  assert.equal(key('keydown', true), false);
  h.modal.querySelector('.jellyseerr-split-arrow').click();
  assert.equal(h.document.activeElement, h.popup().querySelector('button'));
  assert.equal(key('keydown', true), true);
  key('keyup');
  assert.equal(key('keydown'), false);
});

test('an OK held down on the choice for 4K opens the choice of seasons, and not the menu again', async t => {
  const h = moreInfoHarness(t, { config: { JellyseerrEnable4KTvRequests: true }, details: async id => show(id) });
  await h.P.open(1, 'tv');
  h.modal.querySelector('.jellyseerr-split-arrow').focus();
  pressEnter(h);
  assert.equal(h.document.activeElement, h.popup().querySelector('button'));
  pressEnter(h);
  assert.deepEqual([h.popup(), h.seasonPicks.length], [null, 1]);
  pressEnter(h, true);
  assert.equal(h.popup(), null);
});

test('Back pressed in a Jellyfin dialog above the 4K menu is left to that dialog', async t => {
  let spent = 0;
  const h = moreInfoHarness(t, { config: { JellyseerrEnable4KRequests: true } });
  h.JE.core.ui.swallowTvBack = () => { spent++; };
  await h.P.open(1, 'movie');
  h.modal.querySelector('.jellyseerr-split-arrow').click();
  h.document.body.insertAdjacentHTML('beforeend', '<div class="dialogContainer"><button>OK</button></div>');
  const alert = h.document.querySelector('.dialogContainer button');
  alert.focus();
  alert.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Unidentified', keyCode: 461, bubbles: true, cancelable: true }));
  assert.equal(spent, 0);
  assert.ok(h.popup(), 'the menu is still open below, in the modal');
  assert.ok(h.modal.isConnected);
});

test('4K requests go through override rules like the normal ones: an empty settings object and the 4K flag', async t => {
  const h = moreInfoHarness(t, { config: { JellyseerrEnable4KRequests: true } });
  await h.P.open(1, 'movie');
  h.modal.querySelector('.jellyseerr-split-arrow').click();
  h.popup().querySelector('button').click();
  await h.settle();
  assert.equal(h.requests.length, 1);
  assert.deepEqual(plain(h.requests[0].slice(0, 4)), [1, 'movie', {}, true]);
  assert.equal(h.requests[0][4].id, 1);
  assert.equal(h.popup(), null);
  assert.equal(h.modal.querySelector('.je-status-chip').textContent, '4K jellyseerr_btn_requested');

  const single = moreInfoHarness(t, { config: { JellyseerrEnable4KRequests: true }, details: async id => movie(id, { mediaInfo: available }) });
  await single.P.open(1, 'movie');
  single.modal.querySelector('.jellyseerr-request-button').click();
  await single.settle();
  assert.deepEqual(plain(single.requests[0].slice(0, 4)), [1, 'movie', {}, true]);
});

test('with advanced options on, each request control opens the dialog instead of writing', async t => {
  const h = moreInfoHarness(t, { config: { JellyseerrEnable4KRequests: true }, api: { shouldShowAdvanced: () => true } });
  await h.P.open(1, 'movie');
  h.modal.querySelector('.jellyseerr-request-button').click();
  h.modal.querySelector('.jellyseerr-split-arrow').click();
  h.popup().querySelector('button').click();
  assert.deepEqual(h.movieDialogs.map(args => [args[0], args[1], args[3]]), [[1, 'Movie 1', false], [1, 'Movie 1', true]]);
  assert.deepEqual(h.requests, []);
  assert.equal(h.popup(), null);
});

test('during the exit animation nothing in the modal can start a write', async t => {
  const h = moreInfoHarness(t, { details: async id => movie(id, { collection: { id: 9, name: 'Set' } }) });
  await h.P.open(1, 'movie');
  const modal = h.modal;
  const request = modal.querySelector('.jellyseerr-request-button');
  const collection = modal.querySelector('.je-collection-card-button');
  const refresh = modal.querySelector('.modal-refresh');
  h.P.close();
  assert.equal(modal._isClosing, true);
  assert.ok(modal.isConnected, 'still animating out');
  request.click();
  collection.click();
  refresh.click();
  await h.settle();
  assert.deepEqual(h.requests, []);
  assert.deepEqual(h.collections, []);
  assert.equal(refresh.disabled, false);
  // An attached modal that is also closed in its first frame never turns active again.
  const quick = moreInfoHarness(t);
  await quick.P.open(1, 'movie');
  const first = quick.modal;
  quick.P.close();
  quick.clock.run(10);
  assert.equal(first.classList.contains('active'), false);
});

test('TV requests always go through the season picker, with the title of the show', async t => {
  const h = moreInfoHarness(t, { details: async id => show(id), config: { JellyseerrEnable4KTvRequests: true } });
  await h.P.open(5, 'tv');
  h.modal.querySelector('.jellyseerr-split-main').click();
  h.modal.querySelector('.jellyseerr-split-arrow').click();
  h.popup().querySelector('button').click();
  assert.deepEqual(h.seasonPicks.map(args => [args[0], args[1], args[2], args[4]]), [[5, 'tv', 'Show 5', false], [5, 'tv', 'Show 5', true]]);
  assert.equal(h.seasonPicks[0][3].id, 5);
  assert.deepEqual(h.seasonPicks.map(args => args[5]), [true, true], 'the picker may draw from what is on screen here');
  assert.deepEqual(h.requests, []);
});

test('whether Seerr takes single seasons is read before somebody presses, and only until it is known', async t => {
  let known = null, reads = 0;
  const h = moreInfoHarness(t, { details: async id => show(id), api: { knownRequestSettings: () => known, fetchRequestSettings: async () => { reads++; return known = { partialRequestsEnabled: true }; } } });
  await h.P.open(5, 'tv');
  await h.settle();
  assert.equal(reads, 1);
  await h.P.open(6, 'tv');
  await h.settle();
  assert.equal(reads, 1);
});

test('Request More appears only for a show with seasons left, and not after the modal moved on', async t => {
  const release = deferred();
  const check = [];
  const details = async id => show(id, { mediaInfo: { status: 4, jellyfinMediaId: 'lib' } });
  const h = moreInfoHarness(t, { details });
  h.internal.checkForUnrequestedSeasons = (_data, signal) => { check.push(signal); return release.promise; };
  await h.P.open(1, 'tv');
  const old = h.modal.querySelector('[data-mount="je-actions"]');
  h.P.close();
  assert.equal(check[0].aborted, true, 'the lookups are cancelled, not only their result');
  release.resolve(true);
  await h.settle();
  assert.equal(old.children.length, 0);

  const open = moreInfoHarness(t, { details });
  open.internal.checkForUnrequestedSeasons = async () => true;
  await open.P.open(1, 'tv');
  await open.settle();
  assert.equal(open.modal.querySelector('.jellyseerr-request-button').textContent, 'jellyseerr_btn_request_more');
  open.modal.querySelector('.jellyseerr-request-button').click();
  assert.equal(open.seasonPicks.length, 1);
});

test('a redraw cancels the unrequested-seasons check of the render before it', async t => {
  const signals = [];
  const h = moreInfoHarness(t, { details: async id => show(id, { mediaInfo: { status: 4, jellyfinMediaId: 'lib' } }) });
  h.internal.checkForUnrequestedSeasons = (_data, signal) => { signals.push(signal); return new Promise(() => {}); };
  await h.P.open(1, 'tv');
  h.internal.renderActions({ id: 1, name: 'x', mediaInfo: { status: 4, jellyfinMediaId: 'lib' } }, 'tv', h.modal);
  assert.deepEqual(signals.map(signal => signal.aborted), [true, false]);
});

test('a movie Seerr still calls available but the library lost can be requested again', async t => {
  const h = moreInfoHarness(t, { details: async id => movie(id, { mediaInfo: { status: 5 } }) });
  await h.P.open(1, 'movie');
  const button = h.modal.querySelector('.jellyseerr-request-button');
  assert.ok(button);
  button.click();
  await h.settle();
  assert.deepEqual(plain(h.requests[0].slice(0, 4)), [1, 'movie', {}, false]);

  const owned = moreInfoHarness(t, { details: async id => movie(id, { mediaInfo: available }) });
  await owned.P.open(1, 'movie');
  assert.equal(owned.modal.querySelector('.jellyseerr-request-button'), null);
});

test('a deleted movie that is downloading again offers no request in More Info; a 4K download does not block it (upstream 06a03de3)', async t => {
  const downloading = moreInfoHarness(t, { details: async id => movie(id, { mediaInfo: { status: 7, status4k: 1, downloadStatus: [{ downloadId: 'a', size: 4, sizeLeft: 3 }] } }) });
  await downloading.P.open(1, 'movie');
  assert.equal(downloading.modal.querySelector('.jellyseerr-request-button'), null);

  const only4k = moreInfoHarness(t, { details: async id => movie(id, { mediaInfo: { status: 7, status4k: 7, downloadStatus4k: [{ downloadId: 'b', size: 4, sizeLeft: 3 }] } }) });
  await only4k.P.open(1, 'movie');
  assert.ok(only4k.modal.querySelector('.jellyseerr-request-button'));
});

test('a movie requested through the advanced dialog updates the modal; its own request does not fetch again', async t => {
  let fetches = 0;
  const h = moreInfoHarness(t, { details: async id => { fetches++; return movie(id, fetches > 1 ? { mediaInfo: { status: 2 } } : {}); } });
  await h.P.open(1, 'movie');
  // What api.requestMedia announces after the advanced dialog's request.
  h.document.dispatchEvent(new h.window.CustomEvent('jellyseerr-media-requested', { detail: { tmdbId: '1', mediaType: 'movie', is4k: false } }));
  await h.settle();
  assert.equal(fetches, 2);
  assert.equal(h.modal.querySelector('.jellyseerr-request-button'), null);
  assert.equal(h.modal.querySelector('.je-status-chip').textContent, 'jellyseerr_btn_requested');
  h.document.dispatchEvent(new h.window.CustomEvent('jellyseerr-media-requested', { detail: { tmdbId: '1', mediaType: 'tv' } }));
  await h.settle();
  assert.equal(fetches, 2, 'another type with the same id is another title');

  let own = 0;
  const direct = moreInfoHarness(t, { details: async id => { own++; return movie(id); }, api: { requestMedia: async function(id) {
    this.announce?.();
    direct.document.dispatchEvent(new direct.window.CustomEvent('jellyseerr-media-requested', { detail: { tmdbId: String(id), mediaType: 'movie' } }));
    return { media: { status: 2 } };
  } } });
  await direct.P.open(1, 'movie');
  direct.modal.querySelector('.jellyseerr-request-button').click();
  await direct.settle();
  assert.equal(own, 1);
});

for (const [type, is4k] of [['movie', true], ['movie', false], ['tv', true], ['tv', false]]) test(`a ${type} requested in a dialog is marked on the right copy when the details cannot be read again (is4k=${is4k})`, async t => {
  let reads = 0;
  const title = type === 'movie' ? movie : show;
  const h = moreInfoHarness(t, { config: { JellyseerrEnable4KRequests: true, JellyseerrEnable4KTvRequests: true },
    details: async id => { if (++reads > 1) throw new Error('down'); return title(id, { mediaInfo: { status: 1, status4k: 1 } }); } });
  h.internal.checkForUnrequestedSeasons = async () => false;
  h.expectConsoleError(`Failed to fetch ${type} details`);
  await h.P.open(1, type);
  // As core/api.ts announces such a request.
  h.document.dispatchEvent(new h.window.CustomEvent(type === 'tv' ? 'jellyseerr-tv-requested' : 'jellyseerr-media-requested', { detail: { tmdbId: '1', mediaType: type, is4k } }));
  await h.settle();
  assert.deepEqual([...h.modal.querySelectorAll('.je-status-chip')].map(chip => chip.textContent), [is4k ? '4K jellyseerr_btn_requested' : 'jellyseerr_btn_requested']);
});

test('a refresh takes what Seerr no longer sends off the title, and keeps the ratings it fetched itself', async t => {
  let calls = 0;
  const h = moreInfoHarness(t, { ratings: async () => ({ rt: { criticsScore: 80, url: 'https://rt.test/a' } }),
    details: async id => (++calls === 1 ? movie(id, { mediaInfo: { status: 2 }, jeSpoilerGuard: true }) : movie(id)) });
  let seen;
  h.JE.spoilerBlur = { appendSeerrToggle: (_mount, data) => { seen = data; } };
  await h.P.open(1, 'movie');
  await h.settle();
  assert.equal(h.modal.querySelector('.jellyseerr-request-button'), null);
  h.modal.querySelector('.modal-refresh').click();
  await h.settle();
  assert.ok(h.modal.querySelector('.jellyseerr-request-button'));
  assert.equal(seen.mediaInfo, undefined);
  assert.equal(seen.jeSpoilerGuard, undefined);
  assert.equal(seen.ratings.rt.criticsScore, 80);
});

test('closing or redrawing More Info tells the Spoiler Guard button to stop waiting', async t => {
  const h = moreInfoHarness(t);
  let disposed = 0;
  h.JE.spoilerBlur = { appendSeerrToggle: (_mount, _data, _type, onClose) => { onClose?.(() => { disposed++; }); } };
  await h.P.open(1, 'movie');
  await h.settle();
  assert.equal(disposed, 0);
  h.modal.querySelector('.modal-refresh').click();
  await h.settle();
  assert.equal(disposed, 1, 'redraw disposes the previous button wait');
  h.P.close();
  assert.equal(disposed, 2, 'close disposes the open button wait immediately');
});

test('Escape belongs to a dialog on top; on its own it dismisses through history, once', async t => {
  const h = moreInfoHarness(t);
  let backs = 0;
  h.window.history.back = () => backs++;
  await h.P.open(1, 'movie');
  h.document.body.classList.add('jellyseerr-modal-is-open');
  h.document.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(backs, 0);
  h.document.body.classList.remove('jellyseerr-modal-is-open');
  h.document.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  h.document.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(backs, 1);
  h.window.dispatchEvent(new h.window.PopStateEvent('popstate'));
  assert.equal(h.modal._isClosing, true);
});

for (const [how, close] of [
  ['Close', h => h.modal.querySelector('.modal-close').click()],
  ['a press beside it', h => h.modal.querySelector('.modal-overlay').click()],
  ['Escape', h => h.document.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))],
]) test(`over a page of JE's at its own address, which keeps every step back to itself, ${how} closes the window`, async t => {
  const h = moreInfoHarness(t);
  const before = h.window.history.length;
  // As interceptNavigation does (features/shared/standalone-page.ts), which tells it as 'je:popstate' afterwards: Hidden
  // Content, Requests, Calendar and Bookmarks.
  const landed = new Promise(resolve => h.window.addEventListener('popstate', event => { event.stopImmediatePropagation(); resolve(event.state); }, true));
  await h.P.open(1, 'movie');
  assert.equal(h.window.history.length, before + 1);
  close(h);
  assert.equal(h.modal._isClosing, true);
  // The step back takes two timers of the browser's.
  h.clock.run(0);
  h.clock.run(0);
  assert.equal(await landed, null, 'and its entry is taken back');
});

test('over such a page a phone\'s Back closes the window too, and its Close then takes no step more', async t => {
  const h = moreInfoHarness(t);
  let backs = 0; h.window.history.back = () => { backs++; };
  await h.P.open(1, 'movie');
  const own = h.window.history.state, back = state => h.window.dispatchEvent(new h.window.PopStateEvent('je:popstate', { state }));
  back(own);
  assert.ok(!h.modal._isClosing, 'a dialog over it was closed');
  back(null);
  assert.equal(h.modal._isClosing, true);
  h.modal.querySelector('.modal-close').click();
  assert.equal(backs, 0);
});

test('the window closes too when a link in it has put an entry on top of its own', async t => {
  const h = moreInfoHarness(t);
  h.window.history.back = () => {};
  await h.P.open(1, 'movie');
  const backOnIt = () => h.window.dispatchEvent(new h.window.PopStateEvent('popstate', { state: h.window.history.state }));
  backOnIt();
  assert.ok(!h.modal._isClosing, 'a dialog over it was closed');
  // "Open in Jellyfin" on the page of the same title: nothing opens, and Back is one step further away.
  h.document.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  backOnIt();
  assert.equal(h.modal._isClosing, true);
});

for (const [where, address] of [["over a page of JE's at its own address", '#/downloads'], ['on the page of the same title', '#/details?id=lib-1']])
test(`the Jellyfin button in More Info ${where} loads the title anew and closes the window, also when Jellyfin's router still stands at it`, async t => {
  const h = moreInfoHarness(t, { details: async id => ({ ...movie(id), mediaInfo: available }) }), asked = [];
  h.window.location.hash = address;
  const router = h.window.Emby = { Page: { show: path => asked.push(path), lastPath: '/details?id=lib-1' } };
  const press = async () => {
    await h.P.open(1, 'movie');
    const button = h.modal.querySelector('.je-more-info-fact.jellyfin'), entries = h.window.history.length;
    // What Jellyfin's own link button does with a press.
    button.addEventListener('click', event => { event.preventDefault(); router.Page.show(button.getAttribute('href')); });
    button.firstElementChild.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    return [asked.splice(0), h.window.location.hash, h.window.history.length - entries];
  };
  assert.deepEqual(await press(), [[], '#!/details?id=lib-1', 1], 'Jellyfin sends this address on and loads the page');
  h.clock.run(0); await h.settle();
  assert.equal(h.modal._isClosing, true);
  router.Page.lastPath = '/downloads';
  assert.deepEqual((await press())[0], ['#!/details?id=lib-1'], 'any other press is the button\'s own');
});

test('a double click on the Jellyfin button in More Info loads the title once', async t => {
  const h = moreInfoHarness(t, { details: async id => ({ ...movie(id), mediaInfo: available }) }), loaded = [];
  // Jellyfin's router changes the address and knows at once where it stands. It loads a page anew whose address comes with `#!`.
  const page = { lastPath: '/downloads', show(path) { loaded.push(path); h.window.location.hash = `#${page.lastPath = path.slice(2)}`; } };
  h.window.Emby = { Page: page };
  await h.P.open(1, 'movie');
  const button = h.modal.querySelector('.je-more-info-fact.jellyfin');
  button.addEventListener('click', event => { event.preventDefault(); page.show(button.getAttribute('href')); });
  for (const detail of [1, 2]) button.firstElementChild.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true, detail }));
  assert.deepEqual([loaded, h.window.location.hash], [['#!/details?id=lib-1'], '#/details?id=lib-1']);
});

test('a double click on the Jellyfin button in More Info is one step for Back, also where the router moves only after the second click', async t => {
  const h = moreInfoHarness(t, { details: async id => ({ ...movie(id), mediaInfo: available }) }), loaded = [];
  h.window.Emby = { Page: { lastPath: '/home' } };
  const press = async (...details) => {
    await h.P.open(1, 'movie');
    const button = h.modal.querySelector('.je-more-info-fact.jellyfin');
    button.addEventListener('click', event => { event.preventDefault(); loaded.push(button.getAttribute('href')); });
    for (const detail of details) button.firstElementChild.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true, detail }));
    return loaded.splice(0);
  };
  assert.deepEqual(await press(1, 2), ['#!/details?id=lib-1']);
  assert.deepEqual(await press(2), ['#!/details?id=lib-1'], 'the first of the two was on the page under the window');
});

test('a double click on "Available" in More Info loads the title once', async t => {
  const h = moreInfoHarness(t, { details: async id => ({ ...movie(id), mediaInfo: available }) }), address = '#/details?id=lib-1';
  h.window.Emby = { Page: { lastPath: '/search', show() {} } };
  await h.P.open(1, 'movie');
  const link = [...h.modal.querySelectorAll('a[href="#!/details?id=lib-1"]')].find(one => !one.matches('[is]'));
  const followed = detail => link.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true, detail }));
  assert.equal(followed(1), true, 'the browser follows it');
  // Jellyfin goes on to the address without `#!`, and shows the page.
  h.window.location.hash = address;
  h.window.Emby.Page.lastPath = address.slice(1);
  assert.equal(followed(2), false, 'the second click loads the title again');
  assert.equal(h.window.location.hash, address);
});

test('arrow keys stay in the modal, and keys arrive however the shell sends them', async t => {
  const h = moreInfoHarness(t);
  await h.P.open(1, 'movie');
  h.window.history.back = () => { h.backed = true; };
  // Jellyfin's focus manager listens on the document too: the capture listener goes first.
  const arrow = new h.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
  h.document.dispatchEvent(arrow);
  assert.equal(arrow.defaultPrevented, true);
  const typing = h.document.createElement('input');
  h.modal.appendChild(typing);
  typing.focus();
  const inInput = new h.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
  typing.dispatchEvent(inInput);
  assert.equal(inInput.defaultPrevented, false);
  const shell = Object.assign(new h.window.Event('keydown', { bubbles: true }), { key: 'Escape' });
  h.document.dispatchEvent(shell);
  assert.equal(h.backed, true);
});

test('back with a dialog on top leaves the modal open', async t => {
  const h = moreInfoHarness(t);
  await h.P.open(1, 'movie');
  h.document.body.classList.add('jellyseerr-modal-is-open');
  h.window.dispatchEvent(new h.window.PopStateEvent('popstate'));
  assert.equal(h.modal._isClosing, undefined);
});

test('the marks of the seasons that are in the library are in the language of the page', async t => {
  const h = moreInfoHarness(t, { details: async () => show(1, { mediaInfo: { status: 4, status4k: 4, jellyfinMediaId: 'lib', seasons: [{ seasonNumber: 1, status: 5, status4k: 4 }] } }) });
  h.window.ApiClient.ajax = async () => ({ Items: [{ Id: 'jf-s1', IndexNumber: 1, Name: 'Season One' }] });
  h.internal.checkForUnrequestedSeasons = async () => false;
  // The words that German has, and English for the others, as on a page.
  const [english, german] = ['en', 'de'].map(code => JSON.parse(readFileSync(new URL(`../../../Jellyfin.Plugin.JellyfinEnhanced/js/locales/${code}.json`, import.meta.url), 'utf8')));
  const words = { ...english, ...german, jellyseerr_btn_available: 'Verfügbar <b>' };
  h.JE.t = key => words[key] ?? key;
  await h.P.open(1, 'tv');
  await h.settle();
  assert.deepEqual([...h.modal.querySelectorAll('.season-link-chip')].map(chip => chip.textContent), ['Verfügbar <b>', '4K Verfügbar <b>']);
});

test('season links land on the modal they were asked for, and a failed lookup is asked again', async t => {
  const first = deferred();
  let lookups = 0;
  const item = { Items: [{ Id: 'jf-s1', IndexNumber: 1, Name: 'Season One' }] };
  const data = show(1, { mediaInfo: { status: 4, jellyfinMediaId: 'lib', seasons: [{ seasonNumber: 1, status: 5 }] } });
  const h = moreInfoHarness(t, { details: async () => structuredClone(data) });
  h.window.ApiClient.ajax = () => (++lookups === 1 ? first.promise : Promise.resolve(item));
  h.internal.checkForUnrequestedSeasons = async () => false;
  await h.P.open(1, 'tv');
  const old = h.modal;
  h.P.close();
  first.resolve(item);
  await h.settle();
  assert.equal(old.querySelector('[data-season-links]').innerHTML, '');

  let failing = true;
  const retry = moreInfoHarness(t, { details: async () => structuredClone(data) });
  retry.internal.checkForUnrequestedSeasons = async () => false;
  retry.window.ApiClient.ajax = async () => { if (failing) throw new Error('offline'); return item; };
  await retry.P.open(1, 'tv');
  await retry.settle();
  assert.equal(retry.modal.querySelector('.season-link-chip'), null);
  failing = false;
  retry.modal.querySelector('.modal-refresh').click();
  await retry.settle();
  assert.equal(retry.modal.querySelector('.season-link-chip').getAttribute('href'), '#!/details?id=jf-s1');
  assert.equal(retry.modal.querySelector('.season-name').textContent, 'Season One');
});

test('season links come when Jellyfin answers again, and a refresh without an answer keeps the links already shown', async t => {
  const item = { Items: [{ Id: 'jf-s1', IndexNumber: 1, Name: 'Season One' }] };
  const data = show(1, { mediaInfo: { status: 4, jellyfinMediaId: 'lib', seasons: [{ seasonNumber: 1, status: 5 }] } });
  let calls = 0;
  let answer = async () => { throw Object.assign(new Error('bad gateway'), { status: 502 }); };
  const h = moreInfoHarness(t, { details: async () => structuredClone(data) });
  h.internal.checkForUnrequestedSeasons = async () => false;
  h.window.ApiClient.ajax = () => { calls++; return answer(); };
  await h.P.open(1, 'tv');
  await h.settle();
  h.clock.run(10); h.clock.run(60);
  assert.equal(calls, 1);
  assert.equal(h.modal.querySelector('.season-link-chip'), null);
  assert.deepEqual(h.clock.pending(), [5000], 'asks again after 5s when Jellyfin gave no answer');

  answer = async () => item;
  h.clock.run(5000);
  await h.settle();
  assert.equal(calls, 2);
  assert.equal(h.modal.querySelector('.season-link-chip').getAttribute('href'), '#!/details?id=jf-s1');
  assert.equal(h.modal.querySelector('.season-name').textContent, 'Season One');
  assert.deepEqual(h.clock.pending(), [], 'nothing more is asked once Jellyfin answered');

  // Refresh while Jellyfin is away: existing links stay, and it asks again.
  answer = async () => { throw new Error('offline'); };
  h.modal.querySelector('.modal-refresh').click();
  await h.settle();
  assert.equal(calls, 3);
  assert.equal(h.modal.querySelector('.season-link-chip').getAttribute('href'), '#!/details?id=jf-s1');
  assert.deepEqual(h.clock.pending(), [5000]);

  // Jellyfin comes back with "no seasons": distinct from "no answer", clears stale links and stops asking.
  answer = async () => ({ Items: [] });
  h.clock.run(5000);
  await h.settle();
  assert.equal(calls, 4);
  assert.equal(h.modal.querySelector('.season-link-chip'), null);
  assert.deepEqual(h.clock.pending(), []);
});

test('season links ask at most three times (5s, 30s, 2m), and never again when Jellyfin answered no seasons or refused', async t => {
  const data = show(1, { mediaInfo: { status: 4, jellyfinMediaId: 'lib', seasons: [{ seasonNumber: 1, status: 5 }] } });
  const item = { Items: [{ Id: 'jf-s1', IndexNumber: 1, Name: 'Season One' }] };

  // Away: retries at 5s, 30s, 2m, then stops.
  let awayCalls = 0;
  const away = moreInfoHarness(t, { details: async () => structuredClone(data) });
  away.internal.checkForUnrequestedSeasons = async () => false;
  away.window.ApiClient.ajax = async () => { awayCalls++; throw Object.assign(new Error('unavailable'), { status: 503 }); };
  await away.P.open(1, 'tv');
  await away.settle();
  away.clock.run(10); away.clock.run(60);
  assert.equal(awayCalls, 1);
  for (const [index, wait] of [5000, 30_000, 120_000].entries()) {
    assert.deepEqual(away.clock.pending(), [wait], `retry ${index + 1} armed for ${wait}ms`);
    away.clock.run(wait);
    await away.settle();
    assert.equal(awayCalls, index + 2);
  }
  assert.deepEqual(away.clock.pending(), [], 'no fourth retry');

  // "No seasons" ({ Items: [] }): cached as an answer and never retried.
  let emptyCalls = 0, emptyReply = { Items: [] };
  const empty = moreInfoHarness(t, { details: async () => structuredClone(data) });
  empty.internal.checkForUnrequestedSeasons = async () => false;
  empty.window.ApiClient.ajax = async () => { emptyCalls++; return emptyReply; };
  await empty.P.open(1, 'tv');
  await empty.settle();
  empty.clock.run(10); empty.clock.run(60);
  assert.equal(emptyCalls, 1);
  assert.equal(empty.modal.querySelector('.season-link-chip'), null);
  assert.deepEqual(empty.clock.pending(), [], 'empty season list is an answer, not a failure');
  emptyReply = item;
  empty.document.dispatchEvent(new empty.window.CustomEvent('jellyseerr-tv-requested', { detail: { tmdbId: '1', mediaType: 'tv' } }));
  await empty.settle();
  assert.equal(emptyCalls, 1, 'cached empty answer is kept until an explicit refresh');

  // Refusals (403, 404): not asked again.
  for (const status of [403, 404]) {
    let refusedCalls = 0;
    const refused = moreInfoHarness(t, { details: async () => structuredClone(data) });
    refused.internal.checkForUnrequestedSeasons = async () => false;
    refused.window.ApiClient.ajax = async () => { refusedCalls++; throw Object.assign(new Error('refused'), { status }); };
    await refused.P.open(1, 'tv');
    await refused.settle();
    refused.clock.run(10); refused.clock.run(60);
    assert.equal(refusedCalls, 1, `status ${status}: asked once`);
    assert.deepEqual(refused.clock.pending(), [], `status ${status}: not asked again`);
  }
});

test('a refusal from Jellyfin on refresh clears earlier season links without asking again', async t => {
  const item = { Items: [{ Id: 'jf-s1', IndexNumber: 1, Name: 'Season One' }] };
  const data = show(1, { mediaInfo: { status: 4, jellyfinMediaId: 'lib', seasons: [{ seasonNumber: 1, status: 5 }] } });
  let calls = 0, refuse = false;
  const h = moreInfoHarness(t, { details: async () => structuredClone(data) });
  h.internal.checkForUnrequestedSeasons = async () => false;
  h.window.ApiClient.ajax = async () => {
    calls++;
    if (refuse) throw Object.assign(new Error('forbidden'), { status: 403 });
    return item;
  };
  await h.P.open(1, 'tv');
  await h.settle();
  h.clock.run(10); h.clock.run(60);
  assert.equal(h.modal.querySelector('.season-link-chip').getAttribute('href'), '#!/details?id=jf-s1');

  refuse = true;
  h.modal.querySelector('.modal-refresh').click();
  await h.settle();
  assert.equal(calls, 2);
  assert.equal(h.modal.querySelector('.season-link-chip'), null, 'refusal on refresh clears earlier links');
  assert.deepEqual(h.clock.pending(), [], 'refusal is not asked again');
});

test('season links stop asking and never draw into a window that closed, moved to another title, changed account, or refreshed', async t => {
  const show1 = show(1, { mediaInfo: { status: 4, jellyfinMediaId: 'lib-1', seasons: [{ seasonNumber: 1, status: 5 }] } });
  const show2 = show(2, { mediaInfo: { status: 4, jellyfinMediaId: 'lib-2', seasons: [{ seasonNumber: 1, status: 5 }] } });
  const item1 = { Items: [{ Id: 'jf-s1', IndexNumber: 1, Name: 'Show 1 Season 1' }] };

  for (const how of ['close', 'replace', 'other title', 'other media type', 'user switch', 'silent user switch', 'refresh']) {
    let show1Calls = 0, failing = true;
    const h = moreInfoHarness(t, { details: async id => structuredClone(id === 2 ? show2 : show1) });
    h.internal.checkForUnrequestedSeasons = async () => false;
    h.window.ApiClient.getUrl = (path, params) => {
      const query = new URLSearchParams(Object.entries(params || {}).map(([k, v]) => [k, String(v)])).toString();
      return `http://jellyfin.test${path}${query ? `?${query}` : ''}`;
    };
    h.window.ApiClient.ajax = async ({ url }) => {
      if (url.includes('ParentId=lib-2')) return { Items: [] };
      show1Calls++;
      if (failing) throw Object.assign(new Error('down'), { status: 502 });
      return item1;
    };
    await h.P.open(1, 'tv');
    await h.settle();
    h.clock.run(10); h.clock.run(60);
    // First retry runs while open; the second (30s) is armed next.
    h.clock.run(5000);
    await h.settle();
    assert.equal(show1Calls, 2, `${how}: first retry ran while open`);
    assert.deepEqual(h.clock.pending(), [30_000], `${how}: second retry armed`);

    const firstModal = h.modal;
    failing = false;
    if (how === 'close') h.P.close();
    else if (how === 'replace') await h.P.open(2, 'tv');
    else if (how === 'other title') firstModal.dataset.tmdbId = '2';
    else if (how === 'other media type') firstModal.dataset.mediaType = 'movie';
    else if (how === 'user switch') h.switchUser();
    else if (how === 'silent user switch') h.window.ApiClient.getCurrentUserId = () => 'user-b';
    else if (how === 'refresh') firstModal.querySelector('.modal-refresh').click();
    await h.settle();

    if (how === 'close' || how === 'replace' || how === 'user switch' || how === 'refresh') {
      assert.ok(!h.clock.pending().includes(30_000), `${how}: pending 30s retry cleared`);
    }
    h.clock.run();
    await h.settle();

    if (how === 'refresh') {
      assert.equal(show1Calls, 3, 'refresh asked once and cancelled the earlier timer');
      assert.equal(firstModal.querySelector('.season-link-chip').getAttribute('href'), '#!/details?id=jf-s1');
      assert.deepEqual(h.clock.pending(), []);
    } else {
      assert.equal(show1Calls, 2, `${how}: no further request for the old title`);
      assert.equal(firstModal.querySelector('.season-link-chip'), null, `${how}: nothing drawn into old modal`);
      if (how === 'replace') {
        assert.equal(h.modal.querySelector('.season-link-chip'), null, 'replacement title gets no link from the old one');
        assert.notEqual(h.modal.querySelector('.season-name').textContent, 'Show 1 Season 1');
      }
    }
  }

  // An in-flight lookup that settles after the same modal shows another title neither draws nor arms a retry.
  for (const outcome of ['resolve', 'reject']) {
    const pending = deferred();
    const h = moreInfoHarness(t, { details: async () => structuredClone(show1) });
    h.internal.checkForUnrequestedSeasons = async () => false;
    h.window.ApiClient.ajax = () => pending.promise;
    await h.P.open(1, 'tv');
    h.clock.run(10); h.clock.run(60);
    h.modal.dataset.tmdbId = '2';
    if (outcome === 'resolve') pending.resolve(item1);
    else pending.reject(Object.assign(new Error('down'), { status: 502 }));
    await h.settle();
    assert.equal(h.modal.querySelector('.season-link-chip'), null, `in-flight ${outcome}: nothing drawn`);
    assert.deepEqual(h.clock.pending(), [], `in-flight ${outcome}: no retry armed`);
  }
});

test('an item this user cannot open is shown as available, without a link to it', async t => {
  const hidden = { jellyfinMediaIdHidden: true, jellyfinMediaId4kHidden: true };
  const open = async (id, type, mediaInfo) => {
    const seasons = type === 'tv' ? { seasons: [{ seasonNumber: 1, status: 5 }] } : {};
    const h = moreInfoHarness(t, { details: async () => (type === 'tv' ? show : movie)(id, { mediaInfo: { ...mediaInfo, ...seasons } }) });
    h.window.ApiClient.ajax = async () => ({ Items: [{ Id: 'jf-s1', IndexNumber: 1, Name: 'Season One' }] });
    h.internal.checkForUnrequestedSeasons = async () => false;
    await h.P.open(id, type);
    await h.settle();
    return { links: [...h.modal.querySelectorAll('a[href*="details?id="]')].map(link => link.getAttribute('href').split('=')[1]), text: h.modal.textContent };
  };
  const both = { status: 5, status4k: 5, jellyfinMediaId: 'hd', jellyfinMediaId4k: 'uhd' };
  assert.deepEqual([...new Set((await open(1, 'movie', both)).links)].sort(), ['hd', 'uhd']);
  // Often only the 4K library is kept from people.
  assert.deepEqual([...new Set((await open(1, 'movie', { ...both, jellyfinMediaId4kHidden: true })).links)], ['hd']);
  const film = await open(1, 'movie', { ...both, ...hidden });
  assert.deepEqual(film.links, []);
  assert.match(film.text, /jellyseerr_btn_available/);

  const series = { status: 5, jellyfinMediaId: 'lib' };
  assert.deepEqual([...new Set((await open(2, 'tv', series)).links)].sort(), ['jf-s1', 'lib']);
  const show2 = await open(2, 'tv', { ...series, ...hidden });
  assert.deepEqual(show2.links, []);
  assert.match(show2.text, /Season One[^]*jellyseerr_btn_available/);
});

test('a season lookup for a closed modal never fills it', async t => {
  const pending = deferred();
  const h = moreInfoHarness(t, { details: async id => show(id, { seasons: [{ seasonNumber: 1, episodeCount: 2 }] }), api: { fetchTvSeasonDetails: () => pending.promise } });
  await h.P.open(1, 'tv');
  const old = h.modal;
  h.P.close();
  pending.resolve({ overview: 'late', episodes: [{ airDate: '2020-02-02' }] });
  await h.settle();
  assert.equal(old.querySelector('.season-overview'), null);
});

test('date-only values stay on their day in every time zone; unreadable ones are left out', t => {
  const zone = process.env.TZ;
  process.env.TZ = 'America/Los_Angeles';
  t.after(() => { process.env.TZ = zone; });
  const h = moreInfoHarness(t);
  // Dates follow the UI language (upstream 9bc9a8e4): name it, so the machine's own locale does not matter.
  (h.JE.core ?? (h.JE.core = {})).mediaLanguage = { uiLocale: () => 'en-US' };
  const host = h.document.createElement('div');
  host.innerHTML = h.internal.buildModalContent(movie(1, { releaseDate: '2021-01-01' }), 'movie');
  assert.equal(host.querySelector('.year').textContent, '(2021)');
  const released = [...host.querySelectorAll('.je-more-info-stat-row')].find(row => row.textContent.includes('jellyseerr_modal_release_date'));
  assert.equal(released.querySelector('.je-more-info-stat-value').textContent, 'January 1, 2021');
  host.innerHTML = h.internal.buildModalContent(movie(1, { releaseDate: 'soon' }), 'movie');
  assert.equal(host.querySelector('.year').textContent, '(common_not_available)');
  assert.doesNotMatch(host.textContent, /Invalid Date|NaN/);
});

test('where a title stands, how long its episodes are and what Sonarr does with them is said in the user\'s language', t => {
  const h = moreInfoHarness(t);
  const words = { discovery_filter_released: 'Erschienen', jellyseerr_modal_status_returning: 'Wird fortgesetzt', jellyseerr_modal_episode_minutes: '{minutes} Min. je Folge', common_not_available: 'k. A.', downloads_status_client_unavailable: 'Downloader fehlt', downloads_status_paused: 'Angehalten' };
  h.JE.t = (key, params = {}) => Object.entries(params).reduce((text, [name, value]) => text.replace(`{${name}}`, value), words[key] ?? key);
  const host = h.document.createElement('div');
  const stands = () => host.querySelector('.je-more-info-stats-panel .je-more-info-stat-value').textContent;
  host.innerHTML = h.internal.buildModalContent(movie(1, { status: 'Released' }), 'movie');
  assert.equal(stands(), 'Erschienen');
  host.innerHTML = h.internal.buildModalContent(show(1, { status: 'Returning Series', episodeRunTime: [45] }), 'tv');
  assert.deepEqual([stands(), host.querySelector('.runtime').textContent], ['Wird fortgesetzt', '45 Min. je Folge']);
  host.innerHTML = h.internal.buildModalContent(movie(1, { status: 'Lost in a Fire', runtime: 0 }), 'movie');
  assert.deepEqual([stands(), host.querySelector('.runtime').textContent], ['Lost in a Fire', 'k. A.'], 'what TMDB adds one day stays as it is');
  const bars = h.internal.buildDownloadBars(['paused', 'downloadClientUnavailable', 'somethingNew'].map((status, id) => ({ externalId: id, downloadId: `${id}`, title: `T${id}`, status, size: 10, sizeLeft: 5 })));
  assert.deepEqual([...bars.querySelectorAll('.je-download-meta > span:nth-child(2)')].map(span => span.textContent), ['Angehalten', 'Downloader fehlt', 'somethingNew']);
});

// Upstream 9bc9a8e4: the facts panel's dates follow the UI language (still on their calendar day), not always en-US.
test('facts panel dates are written in the UI language, and in English when that language cannot format', t => {
  const zone = process.env.TZ;
  process.env.TZ = 'America/Los_Angeles';
  t.after(() => { process.env.TZ = zone; });
  const h = moreInfoHarness(t);
  const core = h.JE.core ?? (h.JE.core = {});
  const released = (locale, type = 'movie', data = { releaseDate: '2021-01-01' }) => {
    core.mediaLanguage = { dateLocale: () => locale };
    const host = h.document.createElement('div');
    host.innerHTML = h.internal.buildModalContent(type === 'movie' ? movie(1, data) : show(1, data), type);
    return [...host.querySelectorAll('.je-more-info-stat-row')].map(row => [row.querySelector('.je-more-info-stat-label').textContent, row.querySelector('.je-more-info-stat-value').lastChild.textContent]);
  };
  assert.deepEqual(released('de').find(([label]) => label === 'jellyseerr_modal_release_date'), ['jellyseerr_modal_release_date', '1. Januar 2021']);
  assert.deepEqual(released('fr', 'tv', { firstAirDate: '2019-03-31', lastAirDate: '2020-12-31' }).filter(([label]) => /air_date/.test(label)),
    [['jellyseerr_modal_first_air_date', '31 mars 2019'], ['jellyseerr_modal_last_air_date', '31 décembre 2020']]);
  assert.deepEqual(released('not a locale!').find(([label]) => label === 'jellyseerr_modal_release_date'), ['jellyseerr_modal_release_date', 'January 1, 2021']);
});

// Upstream 90d85563: every studio, the release dates by kind and country, and languages by name.
/** More Info with JE's own names of languages; `draw` gives the window's body for a title. */
function facts(t, options = {}) {
  const h = moreInfoHarness(t, { config: { DEFAULT_REGION: 'IE' }, ...options });
  h.load('core/media-language.js');
  const speak = language => h.document.documentElement.setAttribute('lang', language);
  speak('en-US');
  const draw = (data, type = 'movie') => { const host = h.document.createElement('div'); host.innerHTML = h.internal.buildModalContent(type === 'movie' ? movie(1, data) : show(1, data), type); return host; };
  /** Each release as [what it is and where, the day]. */
  const releases = root => [...(fact(root, 'jellyseerr_modal_release_date')?.children ?? [])].map(line => [line.getAttribute('title'), line.lastChild.textContent]);
  return { ...h, get modal() { return h.modal; }, speak, draw, releases };
}
const release = (type, day) => ({ type, release_date: `${day}T00:00:00.000Z` });
const released = (country, ...release_dates) => ({ iso_3166_1: country, release_dates });

test('a film shows its cinema, digital and physical dates from the user\'s country, else the US, in the order of time and without premieres', t => {
  const h = facts(t);
  const both = { releaseDate: '2026-11-13', releases: { results: [
    released('RU', release(5, '2026-01-01')),
    released('US', release(1, '2026-10-01'), release(2, '2026-11-13'), release(3, '2026-11-25'), release(4, '2026-12-15')),
    released('IE', release(1, '2026-10-10'), release(3, '2026-11-27'), release(3, '2026-11-20')),
    released('DE', release(5, '2026-10-30'))
  ] } };
  const window = h.draw(both);
  assert.deepEqual(h.releases(window), [['calendar_cinema_release (IE)', 'November 20, 2026'], ['calendar_digital_release (US)', 'December 15, 2026']]);
  assert.deepEqual([...fact(window, 'jellyseerr_modal_release_date').querySelectorAll('span')].map(icon => [icon.textContent, icon.getAttribute('aria-label')]),
    [['local_movies', 'calendar_cinema_release (IE)'], ['cloud', 'calendar_digital_release (US)']]);
  h.JE.userConfig = { elsewhere: { Region: 'de' } };
  assert.deepEqual(h.releases(h.draw(both)), [['calendar_physical_release (DE)', 'October 30, 2026'], ['calendar_cinema_release (US)', 'November 25, 2026'], ['calendar_digital_release (US)', 'December 15, 2026']]);
});

for (const [name, data, lines] of [
  ['a limited run counts where there is no wide one', { releases: { results: [released('IE', release(2, '2026-02-02'))] } }, [['calendar_cinema_release (IE)', 'February 2, 2026']]],
  ['TMDB\'s own date stands when neither country has one', { releases: { results: [released('KR', release(3, '2026-01-01'))] } }, [[null, 'January 1, 2026']]],
  ['TMDB\'s own date stands before a digital one', { releases: { results: [released('US', release(4, '2026-03-03'))] } }, [[null, 'January 1, 2026'], ['calendar_digital_release (US)', 'March 3, 2026']]],
  ['TMDB\'s own date is not repeated after an earlier or equal digital one', { releases: { results: [released('US', release(4, '2026-01-01'))] } }, [['calendar_digital_release (US)', 'January 1, 2026']]],
  ['a date nobody can read is none', { releases: { results: [released('IE', { type: 3, release_date: 'soon' }, { type: 3 }, null, release(3, '2026-13-45')), null, 7] } }, [[null, 'January 1, 2026']]],
  ['nothing known of releases', {}, [[null, 'January 1, 2026']]],
  ['releases of another form', { releases: { results: 'none' } }, [[null, 'January 1, 2026']]]
]) test(`the release dates of a film: ${name}`, t => {
  const h = facts(t);
  assert.deepEqual(h.releases(h.draw({ releaseDate: '2026-01-01', ...data })), lines);
});

test('a film whose dates Spoiler Guard took away has no row for them', t => {
  const h = facts(t);
  assert.equal(fact(h.draw({ jeYear: '2026', releases: { results: [released('IE', { type: 3, certification: '16' })] } }), 'jellyseerr_modal_release_date'), undefined);
});

test('the original language is named in the user\'s language, also by the codes that only TMDB has', t => {
  const h = facts(t);
  const name = data => fact(h.draw(data), 'jellyseerr_modal_original_language').textContent;
  const unknown = { originalLanguage: 'zz', spokenLanguages: [null, { iso_639_1: 'en', english_name: 'English' }, { iso_639_1: 'zz', english_name: 'Elvish' }] };
  assert.deepEqual([name({ originalLanguage: 'en' }), name({ originalLanguage: 'cn' }), name(unknown), name({ originalLanguage: 'zz' })], ['English', 'Cantonese', 'Elvish', 'ZZ']);
  assert.equal(name({ originalLanguage: 'zz', spokenLanguages: [{ iso_639_1: 'zz', englishName: 'Elvish' }] }), 'Elvish', 'as Seerr writes them for a series');
  h.speak('fr');
  h.JE.t = key => ({ audio_language_no_dialogue: 'Aucun dialogue' })[key] ?? key;
  assert.deepEqual([name({ originalLanguage: 'en' }), name({ originalLanguage: 'cn' }), name({ originalLanguage: 'xx' })], ['Anglais', 'Cantonais', 'Aucun dialogue']);
  // A browser without names for languages.
  h.JE.core.mediaLanguage = {};
  assert.deepEqual([name(unknown), name({ originalLanguage: 'en' })], ['Elvish', 'EN']);
});

test('three studios are shown and the others wait behind Read More, which a press opens and closes', async t => {
  const studios = count => Array.from({ length: count }, (_, i) => ({ name: `Studio ${i + 1} <b>` }));
  const h = facts(t, { details: async id => movie(id, { productionCompanies: [...studios(5), { name: '' }, {}] }) });
  const few = fact(h.draw({ productionCompanies: [...studios(3), { name: null }] }), 'jellyseerr_modal_studios');
  assert.deepEqual([few.children.length, few.querySelector('button')], [3, null], 'a studio without a name is none');
  assert.equal(fact(h.draw({ productionCompanies: [] }), 'jellyseerr_modal_studios'), undefined);
  await h.P.open(1, 'movie');
  const row = fact(h.modal, 'jellyseerr_modal_studios'), button = row.querySelector('button');
  const state = () => [[...row.querySelectorAll('div:not([hidden])')].map(line => line.textContent).join(), button.textContent, button.getAttribute('aria-expanded')];
  const three = ['Studio 1 <b>,Studio 2 <b>,Studio 3 <b>', 'reviews_read_more', 'false'];
  assert.deepEqual(state(), three);
  button.click();
  assert.deepEqual(state(), ['Studio 1 <b>,Studio 2 <b>,Studio 3 <b>,Studio 4 <b>,Studio 5 <b>', 'reviews_read_less', 'true']);
  button.click();
  assert.deepEqual(state(), three);
});

test('an OK held down on Read More opens the studios once', async t => {
  const h = facts(t, { details: async id => movie(id, { productionCompanies: Array.from({ length: 5 }, (_, i) => ({ name: `S${i}` })) }) });
  await h.P.open(1, 'movie');
  const button = h.modal.querySelector('.je-more-info-studios-toggle');
  button.focus();
  pressEnter(h);
  for (let i = 0; i < 3; i++) pressEnter(h, true);
  assert.equal(button.getAttribute('aria-expanded'), 'true');
});

test('the days a series was on carry the TV icon', t => {
  const h = facts(t);
  const window = h.draw({ firstAirDate: '2026-02-03', lastAirDate: '2026-04-05' }, 'tv');
  for (const [label, day] of [['jellyseerr_modal_first_air_date', 'February 3, 2026'], ['jellyseerr_modal_last_air_date', 'April 5, 2026']]) {
    assert.deepEqual([fact(window, label).querySelector('span').textContent, fact(window, label).lastChild.textContent], ['tv', day]);
  }
});

test('another language or country chosen while the window is open is there at once, and the studios stay as they were', async t => {
  const { live, change } = liveFixture();
  let asked = 0;
  const h = facts(t, { je: { live }, config: { DEFAULT_REGION: 'IE', JellyseerrEnabled: true }, details: async id => { asked++; return movie(id, {
    originalLanguage: 'en', productionCompanies: Array.from({ length: 5 }, (_, i) => ({ name: `S${i}` })),
    releases: { results: [released('IE', release(3, '2026-11-20')), released('DE', release(3, '2026-11-19'))] } }); } });
  await h.P.open(1, 'movie');
  await h.settle();
  const modal = h.modal, seen = () => [h.releases(h.modal)[0], fact(h.modal, 'jellyseerr_modal_original_language').textContent];
  assert.deepEqual(seen(), [['calendar_cinema_release (IE)', 'November 20, 2026'], 'English']);
  h.modal.querySelector('.je-more-info-studios-toggle').click();
  h.modal.querySelector('.je-more-info-studios-toggle').focus();
  h.speak('de');
  change({ words: true });
  await h.settle();
  assert.deepEqual(seen(), [['calendar_cinema_release (IE)', '20. November 2026'], 'Englisch']);
  h.JE.pluginConfig.DEFAULT_REGION = 'DE';
  change({ config: ['DEFAULT_REGION'] });
  await h.settle();
  assert.deepEqual(seen(), [['calendar_cinema_release (DE)', '19. November 2026'], 'Englisch']);
  const button = h.modal.querySelector('.je-more-info-studios-toggle');
  assert.deepEqual([button.getAttribute('aria-expanded'), h.modal.querySelectorAll('[data-extra-studio]:not([hidden])').length, h.document.activeElement === button], ['true', 2, true]);
  assert.deepEqual([h.modal === modal, asked], [true, 1], 'the same window, and Seerr is not asked again');
});

for (const [what, selector, nth] of [['Read More', '.je-more-info-studios-toggle', 0], ['the second trailer', '.trailer-item', 1], ['a link below the facts', '.je-more-info-fact', 2]]) test(`a window drawn anew on a TV stays where it was scrolled to, and the remote stays on ${what} without a step elsewhere`, async t => {
  const { live, change } = liveFixture();
  const h = facts(t, { je: { live }, config: { JellyseerrEnabled: true }, details: async id => movie(id, { originalLanguage: 'en', productionCompanies: Array.from({ length: 5 }, (_, i) => ({ name: `S${i}` })),
    relatedVideos: [1, 2, 3].map(i => ({ site: 'YouTube', type: 'Trailer', key: `abcdefghij${i}`, name: `T${i}`, url: `https://www.youtube.com/watch?v=abcdefghij${i}` })) }) });
  h.JE.core.ui.isTvLayout = () => true;
  await h.P.open(1, 'movie');
  await h.settle();
  const control = () => h.modal.querySelectorAll(selector)[nth], before = control();
  before.focus();
  assert.equal(h.document.activeElement, before);
  // (On a wide window that is no TV the facts scroll on their own beside the rest.)
  const places = { '.modal-content': 180, '.je-more-info-right-panel': 90 }, part = name => h.modal.querySelector(name);
  for (const [name, top] of Object.entries(places)) part(name).scrollTop = top;
  // Jellyfin scrolls to whatever gets the focus on a TV, also when that lasted for a moment only.
  const focused = [];
  h.document.addEventListener('focusin', event => focused.push(event.target));
  h.speak('de');
  change({ words: true });
  await h.settle();
  assert.equal(fact(h.modal, 'jellyseerr_modal_original_language').textContent, 'Englisch');
  assert.deepEqual(Object.fromEntries(Object.keys(places).map(name => [name, part(name).scrollTop])), places);
  assert.notEqual(control(), before, 'it is drawn anew');
  assert.deepEqual(focused.map(one => one.className), [before.className]);
  assert.equal(focused[0], control());
});

/** An open window with 4K and Spoiler Guard's button, on a TV or not. `redraw` changes something elsewhere that draws the window anew. */
async function drawnAnew(t, { tv = true, details = id => movie(id, { originalLanguage: 'en' }) } = {}) {
  const { live, change } = liveFixture();
  const h = facts(t, { je: { live }, config: { JellyseerrEnabled: true, JellyseerrEnable4KRequests: true }, details: async id => details(id) });
  h.JE.core.ui.isTvLayout = () => tv;
  h.JE.spoilerBlur = { appendSeerrToggle(mount) { const button = h.document.createElement('button'); button.className = 'je-spoiler-pending-btn'; mount.append(button); } };
  await h.P.open(1, 'movie');
  await h.settle();
  return { ...h, get modal() { return h.modal; }, focused: () => h.document.activeElement, async redraw(how) {
    if (how === 'all of it') h.speak('de');
    change(how === 'all of it' ? { words: true } : how === 'its details' ? { answers: true } : { config: ['DEFAULT_REGION'] });
    await h.settle();
  } };
}
const waits = (h, tv) => (tv ? h.modal.querySelector('.modal-close') : h.modal);

for (const how of ['only its actions', 'all of it']) {
  for (const [what, selector] of [['Spoiler Guard\'s button', '.je-spoiler-pending-btn'], ['the arrow for 4K', '.jellyseerr-split-arrow']])
    test(`the remote stays on ${what} when the window is drawn anew, ${how}`, async t => {
      const h = await drawnAnew(t), content = h.modal.querySelector('.modal-content'), before = h.modal.querySelector(selector);
      before.focus();
      const focused = [];
      h.document.addEventListener('focusin', event => focused.push(event.target));
      await h.redraw(how);
      assert.equal(h.modal.querySelector('.modal-content') === content, how === 'only its actions');
      assert.notEqual(h.modal.querySelector(selector), before, 'it is drawn anew');
      assert.equal(h.focused().className, before.className);
      assert.deepEqual(focused, [h.modal.querySelector(selector)], 'without a step elsewhere');
    });
  for (const tv of [true, false]) test(`the open 4K menu goes when the window is drawn anew, ${how}, and the focus to ${tv ? 'Close on a TV' : 'the window'}`, async t => {
    const h = await drawnAnew(t, { tv });
    h.modal.querySelector('.jellyseerr-split-arrow').click();
    assert.ok(h.popup().contains(h.focused()));
    await h.redraw(how);
    assert.equal(h.popup(), null);
    assert.equal(h.focused(), waits(h, tv));
  });
}

for (const tv of [true, false]) test(`Request in 4K does not take the focus of the Request that is gone (${tv ? 'TV' : 'desktop'})`, async t => {
  let there = false;
  const h = await drawnAnew(t, { tv, details: id => movie(id, there ? { mediaInfo: { ...available, status4k: 1 } } : {}) });
  h.modal.querySelector('.jellyseerr-request-button').focus();
  there = true;
  await h.redraw('its details');
  assert.equal(h.modal.querySelectorAll('.jellyseerr-request-button').length, 1);
  assert.match(h.modal.querySelector('.jellyseerr-request-button').textContent, /4k/i);
  assert.equal(h.focused(), waits(h, tv));
});

test('a second OK on a TV after Request does not ask for the film in 4K', async t => {
  const h = await drawnAnew(t);
  const press = () => { h.document.activeElement.click(); return h.settle(); };
  h.modal.querySelector('.jellyseerr-request-button').focus();
  await press();
  assert.match(h.modal.querySelector('.jellyseerr-request-button').textContent, /4k/i);
  const on = h.focused(), close = waits(h, true);
  await press();
  assert.deepEqual(h.requests.map(([id, type,, is4k]) => [id, type, is4k]), [[1, 'movie', false]]);
  assert.equal(on, close);
});

test('a remote whose button went before the window was drawn anew is on Close then', async t => {
  const h = await drawnAnew(t);
  h.document.activeElement.blur();
  await h.redraw('only its actions');
  assert.equal(h.focused(), waits(h, true));
});

test('a backfilled season date keeps its year in every time zone', async t => {
  const zone = process.env.TZ;
  process.env.TZ = 'America/Los_Angeles';
  t.after(() => { process.env.TZ = zone; });
  const data = show(1, { seasons: [{ seasonNumber: 1, episodeCount: 8 }] });
  const h = moreInfoHarness(t, { details: async () => data, api: { fetchTvSeasonDetails: async () => ({ episodes: [{ airDate: '2020-01-01' }] }) } });
  await h.P.open(1, 'tv');
  await h.settle();
  assert.match(h.modal.querySelector('.season-meta').textContent, /2020/);
  assert.doesNotMatch(h.modal.querySelector('.season-meta').textContent, /2019/);
});

test('requester avatars keep the path the protected loader recognises', async t => {
  const hydrated = [];
  const h = moreInfoHarness(t, { details: async id => movie(id, { mediaInfo: { status: 2, requests: [
    { requestedBy: { displayName: 'Ann', avatar: '/avatar/a b.png' } }, { requestedBy: { displayName: 'Ann', avatar: '/other.png' } },
    { is4k: true, requestedBy: { displayName: 'Ann' } }, { requestedBy: { username: 'Bob', avatar: 'https://gravatar.test/b' } }, { requestedBy: {} }
  ] } }), je: { helpers: { hydrateAvatarImages: root => hydrated.push(root) } } });
  await h.P.open(1, 'movie');
  const items = [...h.modal.querySelectorAll('.je-requested-by-item')];
  assert.deepEqual(items.map(item => item.querySelector('.je-requested-by-name').textContent), ['Ann', 'Ann (4K)', 'Bob']);
  assert.deepEqual(items.map(item => item.querySelector('img')?.getAttribute('data-avatar-src')), ['/JellyfinEnhanced/proxy/avatar?path=%2Favatar%2Fa%20b.png', undefined, undefined], 'a picture elsewhere is not loaded');
  assert.equal(hydrated.length, 1);
});

test('an unknown media type fails like a missing title, without asking Seerr', async t => {
  const asked = [];
  const h = moreInfoHarness(t, { details: async id => { asked.push(id); return movie(id); } });
  h.expectConsoleError(/jellyseerr_modal_load_failed/);
  await h.P.open(1, 'person');
  assert.equal(asked.length, 0);
  assert.equal(h.errors.length, 1);
  assert.equal(h.modal, null);
});

test('a TMDB and a Seerr link use the configured base, sub-path included', async t => {
  const h = moreInfoHarness(t, { api: { resolveJellyseerrBaseUrl: () => 'https://home.test/seerr' }, details: async id => movie(id, { imdbId: 'tt1', mediaInfo: available }) });
  await h.P.open(1, 'movie');
  const links = Object.fromEntries([...h.modal.querySelectorAll('.je-more-info-fact')].map(link => [link.className.replace('je-more-info-fact ', ''), link.getAttribute('href')]));
  assert.equal(links.jellyseerr, 'https://home.test/seerr/movie/1');
  assert.equal(links.jellyfin, '#!/details?id=lib-1');
  assert.equal(links.simkl, 'https://api.simkl.com/redirect?to=Simkl&imdb=tt1');
  assert.equal(links.imdb, 'https://www.imdb.com/title/tt1');
});

test('the shared registry and public facade keep their names, and the modal its close flag', async t => {
  const h = moreInfoHarness(t);
  for (const name of ['fetchRatings', 'fetchMediaDetails', 'getContentRating', 'showError', 'formatCurrency', 'backfillSeasonMetadata', 'getSeasonStatusInfo', 'getSeasonJellyfinId',
    'buildSeasonAvailabilityLinks', 'fetchJellyfinSeasonMap', 'enrichSeasonCardsWithJellyfinLinks', 'checkForUnrequestedSeasons', 'buildSeasonsSection', 'buildRatingLogos', 'buildMediaFacts', 'placeRatings',
    'buildStatusChip', 'resolveStatusLabel', 'buildDownloadBars', 'buildModalContent', 'buildRightPanel', 'buildStreamingProviders', 'buildCollectionCard', 'buildKeywordsSection', 'buildCrewSection',
    'buildTrailersSection', 'buildCastSection', 'buildPersonPlaceholder', 'toggleStudios', 'buildTvActions', 'buildSingleTv4kButton', 'buildTvRequestMoreButton', 'buildSingle4kButton', 'buildMovieActions',
    'showAsked', 'maybeRenderMoreInfoQuotaChip', 'renderActions']) assert.equal(typeof h.internal[name], 'function', name);
  for (const name of ['open', 'close', 'checkForUnrequestedSeasons']) assert.equal(typeof h.P[name], 'function', name);
  await h.P.open(1, 'movie');
  const modal = h.modal;
  h.P.close();
  // Spoiler Guard's toggle reads this flag to refuse a modal on its way out.
  assert.equal(modal._isClosing, true);
  h.clock.run(300);
  assert.equal(h.modal, null);
  assert.equal(modal.isConnected, false);
});

test('the exit announces the close that releases held-back work, and a replacement outlives it', async t => {
  const h = moreInfoHarness(t);
  let closed = 0;
  h.document.addEventListener('jellyseerr-more-info-closed', () => closed++);
  await h.P.open(1, 'movie');
  await h.P.open(2, 'movie');
  h.clock.run(300);
  assert.equal(closed, 1);
  assert.equal(h.modal.dataset.tmdbId, '2');
  assert.equal(h.document.querySelectorAll('.je-more-info-modal').length, 1);
});

test('the stylesheet is installed once, under its id', t => {
  const h = moreInfoHarness(t);
  const css = [];
  h.JE.core.ui.injectCss = (id, text) => css.push([id, text]);
  h.load('jellyseerr/moreinfo/more-info-modal-styles.js');
  assert.equal(css[0][0], 'je-more-info-modal-styles');
  assert.match(css[0][1], /\.je-more-info-modal \{/);
  assert.equal(strictEscape(css[0][1]).length > css[0][1].length, true);
});

// Upstream 79a90422 (#1058): the streaming row reads Seerr's own detail, so it needs no TMDB key,
// and it can follow the user's Seerr streaming region.
const regional = { watchProviders: [
  { iso_3166_1: 'US', flatrate: [{ id: 1, name: 'US Stream', logoPath: '/us.png' }] },
  { iso_3166_1: 'DE', flatrate: [{ id: 2, name: 'DE Stream', logoPath: '/de.png' }] }] };
const streamingRow = h => {
  const list = h.modal.querySelector('.je-more-info-providers-list');
  return list ? { region: list.getAttribute('title'), names: [...list.querySelectorAll('img')].map(img => img.getAttribute('alt')) } : null;
};
test('the streaming row needs no TMDB key and then shows only the user\'s own region', async t => {
  const h = moreInfoHarness(t, { config: { TmdbEnabled: false, JellyseerrEnabled: true, DEFAULT_REGION: 'GB' }, details: async id => movie(id, regional) });
  h.JE.userConfig = { elsewhere: { Region: 'de' } };
  await h.P.open(1, 'movie');
  assert.deepEqual(streamingRow(h), { region: 'DE', names: ['DE Stream'] });
  // A country Seerr lists nothing for shows no other country's services.
  h.JE.userConfig = { elsewhere: {} };
  await h.P.open(2, 'movie');
  assert.equal(streamingRow(h), null);
  // With TMDB the row still falls back to the US list, and says so.
  const tmdb = moreInfoHarness(t, { config: { TmdbEnabled: true, DEFAULT_REGION: 'GB' }, details: async id => movie(id, regional) });
  await tmdb.P.open(1, 'movie');
  assert.deepEqual(streamingRow(tmdb), { region: 'US', names: ['US Stream'] });
});
test('the streaming row follows the user\'s Seerr streaming region when the admin option is on', async t => {
  let asked = 0;
  const api = { streamingRegion: null, async getStreamingRegion() { asked++; this.streamingRegion = 'DE'; return 'DE'; } };
  const h = moreInfoHarness(t, { config: { JellyseerrEnabled: true, ElsewhereUseSeerrRegion: true }, details: async id => movie(id, regional), api });
  h.JE.userConfig = { elsewhere: { Region: 'US' } };
  await h.P.open(1, 'movie');
  assert.equal(asked, 1);
  assert.deepEqual(streamingRow(h), { region: 'DE', names: ['DE Stream'] });
  // Without the option the user's own Elsewhere country stays, and Seerr is not asked.
  let offAsked = 0;
  const off = moreInfoHarness(t, { config: { JellyseerrEnabled: true }, details: async id => movie(id, regional),
    api: { streamingRegion: 'DE', async getStreamingRegion() { offAsked++; return 'DE'; } } });
  off.JE.userConfig = { elsewhere: { Region: 'US' } };
  await off.P.open(1, 'movie');
  assert.equal(offAsked, 0);
  assert.deepEqual(streamingRow(off), { region: 'US', names: ['US Stream'] });
});

/**
 * More Info on a show whose second season has a name that tells the end, until `guard()` switches Spoiler Guard on. `seasons` answers
 * Jellyfin's lookup of the seasons, `details` can hold up Seerr's of the title. `named` is what Seerr calls the season, `bare` leaves the rest of it out.
 */
async function telling(t, { seasons = async items => ({ Items: items }), details = async title => title, title = {}, named, bare = false, api = {}, ratings } = {}) {
  const { live, change } = liveFixture();
  let guarded = false;
  const name = () => (guarded ? 'Season 2' : 'The Death of Bob'), rest = bare ? {} : { airDate: '2020-01-01', posterPath: '/s.jpg', overview: 'o' };
  const h = moreInfoHarness(t, { je: { live }, config: { JellyseerrEnabled: true }, api, ratings: ratings && (() => ratings(guarded)), details: () => details(show(1, { jeSpoilerGuard: guarded,
    mediaInfo: { status: 4, jellyfinMediaId: 'lib', seasons: [{ seasonNumber: 1, status: 5 }, { seasonNumber: 2, status: 5 }] },
    seasons: [{ seasonNumber: 1, episodeCount: 8, name: 'Season 1', ...rest }, { seasonNumber: 2, episodeCount: 8, name: named ?? name(), ...rest }], ...title }), guarded) });
  h.window.ApiClient.ajax = () => seasons([{ Id: 'jf-s1', IndexNumber: 1, Name: 'Season 1' }, { Id: 'jf-s2', IndexNumber: 2, Name: name() }], guarded);
  h.internal.checkForUnrequestedSeasons = async () => true;
  await h.P.open(1, 'tv');
  await h.settle();
  const { settle } = h;
  return Object.assign(Object.create(h, { modal: { get: () => h.modal } }), {
    names: () => [...h.modal.querySelectorAll('.season-name')].map(season => season.textContent),
    async guard() { guarded = true; change({ answers: true }); await settle(); }
  });
}
const never = () => new Promise(() => {});

for (const [how, answer] of [['answers', async items => ({ Items: items })], ['is slow', never], ['does not answer', async () => { throw Object.assign(new Error('offline'), { status: 503 }); }]])
test(`once Spoiler Guard is switched on, More Info does not put back the name of a season that it hides, when Jellyfin ${how}`, async t => {
  const h = await telling(t, { seasons: (items, guarded) => (guarded ? answer(items) : Promise.resolve({ Items: items })) });
  assert.deepEqual(h.names(), ['Season 1', 'The Death of Bob'], 'before');
  await h.guard();
  assert.deepEqual(h.names(), ['Season 1', 'Season 2']);
});

test('a title that is guarded already loses the names and the ratings that Spoiler Guard hides from now on too', async t => {
  const h = await telling(t, { title: { jeSpoilerGuard: true }, named: 'Season 2', seasons: (items, guarded) => (guarded ? never() : Promise.resolve({ Items: items })),
    ratings: async guarded => (guarded ? {} : { criticsScore: 81 }) });
  const rated = () => /81%/.test(h.modal.querySelector('[data-mount="ratings"]').textContent);
  assert.deepEqual([h.names()[1], rated()], ['The Death of Bob', true], 'before');
  await h.guard();
  assert.deepEqual([h.names()[1], rated()], ['Season 2', false]);
});

test('what Jellyfin was asked before Spoiler Guard was switched on names no season after it', async t => {
  const before = deferred(), title = deferred();
  const h = await telling(t, { seasons: (items, guarded) => (guarded ? never() : before.promise.then(() => ({ Items: items }))), details: async (answer, guarded) => { if (guarded) await title.promise; return answer; } });
  await h.guard();
  before.resolve(); // While the window waits for the title as it is now.
  await h.settle();
  title.resolve();
  await h.settle();
  assert.deepEqual(h.names(), ['Season 1', 'Season 2']);
});

test('what bare seasons were to be filled in with before Spoiler Guard was switched on does not come after it', async t => {
  const before = deferred();
  let asked = 0;
  const h = await telling(t, { bare: true, api: { fetchTvSeasonDetails: (_id, seasonNumber) => (asked++ < 2 ? before.promise.then(() => ({ seasonNumber, name: `The Death of Bob ${seasonNumber}`, overview: 'Bob dies.' })) : never()) } });
  await h.guard();
  before.resolve();
  await h.settle();
  assert.deepEqual([h.names(), h.modal.querySelectorAll('.season-overview').length], [['Season 1', 'Season 2'], 0]);
});

test('a Refresh pressed before Spoiler Guard was switched on hands no name on to the window that asks for seasons', async t => {
  const before = deferred();
  let asked = 0;
  const h = await telling(t, { details: async (answer, guarded) => { if (!guarded && asked++) await before.promise; return answer; } }), refresh = () => h.modal.querySelector('.modal-refresh');
  refresh().click();
  await h.guard();
  before.resolve();
  await h.settle();
  h.modal.querySelector('.jellyseerr-request-button').click();
  assert.deepEqual([h.seasonPicks[0][3].seasons[1].name, refresh().disabled, refresh().classList.contains('loading')], ['Season 2', false, false]);
});
