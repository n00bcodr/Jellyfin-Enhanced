// Every setting of the details page, changed while the page is open: it becomes the page that a fresh one would be, in both
// directions, and never two of anything (docs/rewrite/live.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import { deferred } from '../../helpers/harness.mjs';
import { answerTo, detailsPage, everything } from '../../helpers/details-page.mjs';
import { settle } from '../../helpers/runtime/clock.mjs';

// The link to Seerr is Seerr's.
const MINE = everything.parts.filter(([file]) => !file.startsWith('jellyseerr/'));
const clone = value => JSON.parse(JSON.stringify(value));
async function open(t, { config = {}, settings = {}, ...options } = {}) {
  const h = detailsPage(t, { ...everything, parts: MINE, ...options, config: clone({ ...everything.config, ...config }), settings: clone({ ...everything.settings, ...settings }) });
  h.document.documentElement.lang = 'de';
  h.draw(); await settle();
  return h;
}
/** The page as somebody sees it, a line for each element: without room kept for what did not come. */
function seen(h) {
  const lines = [], hidden = element => /visibility: hidden|display: none/.test(element.getAttribute('style') ?? '');
  const look = (element, depth) => {
    if (hidden(element)) return;
    if (element.matches('.streaming-lookup-container')) element.style.minHeight = '';
    const attributes = [...element.attributes].map(({ name, value }) => value ? `${name}=${value}` : name).filter(text => text !== 'style' && text !== 'class').sort().join(' ');
    const text = [...element.childNodes].filter(node => node.nodeType === 3).map(node => node.data.trim()).join('');
    lines.push(`${' '.repeat(depth)}<${element.localName} ${attributes}> ${text}`);
    // Links of several features come in the order in which their answers do.
    const children = [...element.children];
    if (element.matches('.itemExternalLinks')) children.sort((a, b) => a.className.localeCompare(b.className));
    for (const child of children) look(child, depth + 1);
  };
  look(h.page, 0);
  return lines;
}
function assertSame(actual, expected, when) {
  const at = expected.findIndex((line, index) => line !== actual[index]);
  if (at < 0 && actual.length === expected.length) return;
  const near = lines => lines.slice(Math.max(0, at - 1), at < 0 ? undefined : at + 3).join('\n').slice(0, 900);
  assert.fail(`${when}: the open page has\n${near(actual)}\nwhere a fresh one has\n${near(expected)}`);
}

/** [what, values a page opens with, values it gets, more of the page] */
const CHANGES = [
  ['progress', { settings: { showWatchProgress: true } }, { settings: { showWatchProgress: false } }],
  ['how progress is shown', { settings: { watchProgressMode: 'percentage' } }, { settings: { watchProgressMode: 'time' } }],
  ['how its time is written', { settings: { watchProgressMode: 'time', watchProgressTimeFormat: 'hours' } }, { settings: { watchProgressTimeFormat: 'long' } }],
  ['file size', { settings: { showFileSizes: true } }, { settings: { showFileSizes: false } }],
  ['bitrate', { settings: { showItemBitrate: true } }, { settings: { showItemBitrate: false } }],
  ['which bitrate', { settings: { showItemBitrate: true, itemBitrateMode: 'video' } }, { settings: { itemBitrateMode: 'total' } }],
  ['audio languages', { settings: { showAudioLanguages: true } }, { settings: { showAudioLanguages: false } }],
  ['release dates', { config: { ShowReleaseDates: true } }, { config: { ShowReleaseDates: false } }],
  ['release dates without TMDB', { config: { TmdbEnabled: true } }, { config: { TmdbEnabled: false }, answers: true }],
  ['the country of the release dates and services', { config: { DEFAULT_REGION: 'US' } }, { config: { DEFAULT_REGION: 'DE' } }],
  ['Elsewhere', { config: { ElsewhereEnabled: true } }, { config: { ElsewhereEnabled: false } }],
  ['which services count', { config: { DEFAULT_PROVIDERS: '' } }, { config: { DEFAULT_PROVIDERS: 'Hulu' } }],
  ['which services do not', { config: { IGNORE_PROVIDERS: '' } }, { config: { IGNORE_PROVIDERS: 'Netflix' } }],
  ['words for "nowhere"', { config: { DEFAULT_REGION: 'FR', ElsewhereCustomBrandingText: '' } }, { config: { ElsewhereCustomBrandingText: 'Ask Alex' } }],
  ['the picture beside them', { config: { DEFAULT_REGION: 'FR', ElsewhereCustomBrandingText: 'Ask Alex', ElsewhereCustomBrandingImageUrl: '' } }, { config: { ElsewhereCustomBrandingImageUrl: 'https://img.test/a.png' } }],
  ['an uploaded picture', { config: { DEFAULT_REGION: 'FR', ElsewhereCustomBrandingText: 'Ask Alex', ElsewhereCustomBrandingIconVersion: '' } }, { config: { ElsewhereCustomBrandingIconVersion: '7' } }],
  ['services of a season', { config: { ElsewhereSeasonProviders: true } }, { config: { ElsewhereSeasonProviders: false } }, { id: 'season' }],
  ['TMDB reviews', { config: { ShowReviews: true } }, { config: { ShowReviews: false } }],
  ['reviews of users', { config: { ShowUserReviews: true } }, { config: { ShowUserReviews: false } }],
  ['reviews of AniList', { config: { ShowAnilistReviews: false } }, { config: { ShowAnilistReviews: true } }],
  ['all reviews', { config: { ShowReviews: true, ShowUserReviews: true } }, { config: { ShowReviews: false, ShowUserReviews: false } }],
  ['translation of reviews', { config: { ReviewTranslationEnabled: false, ReviewTranslationServer: true } }, { config: { ReviewTranslationEnabled: true } }],
  ['the translation server', { config: { ReviewTranslationEnabled: true, ReviewTranslationServer: false } }, { config: { ReviewTranslationServer: true }, answers: true }],
  ['reviews open', { settings: { reviewsExpandedByDefault: false } }, { settings: { reviewsExpandedByDefault: true } }],
  ['content warnings', { config: { DoesTheDogDieEnabled: true } }, { config: { DoesTheDogDieEnabled: false } }],
  ['content warnings open', { settings: { contentWarningsExpanded: false } }, { settings: { contentWarningsExpanded: true } }],
  ['MDBList ratings', { config: { MdblistRatingsEnabled: true } }, { config: { MdblistRatingsEnabled: false } }],
  ['MDBList ratings on this page', { config: { MdblistRatingsShowOnItemDetails: true } }, { config: { MdblistRatingsShowOnItemDetails: false } }],
  ['which ratings', { config: { MdblistRatingsSources: 'imdb' } }, { config: { MdblistRatingsSources: 'trakt' } }],
  ['how ratings are written', { config: { MdblistRatingsScale: '100', MdblistRatingsShowPercentSymbol: false } }, { config: { MdblistRatingsScale: '10', MdblistRatingsShowPercentSymbol: true } }],
  ['Sonarr and Radarr links', { config: { ArrLinksEnabled: true } }, { config: { ArrLinksEnabled: false } }],
  ['Sonarr and Radarr links as text', { config: { ShowArrLinksAsText: false } }, { config: { ShowArrLinksAsText: true } }],
  ['the state in a link', { config: { ArrLinksShowStatusSingle: false } }, { config: { ArrLinksShowStatusSingle: true } }],
  ['the Radarr servers', { config: { RadarrInstances: [{ Name: 'A', Url: 'http://a' }] } }, { config: { RadarrInstances: [] } }],
  ['the Bazarr address', { config: { BazarrUrl: '' } }, { config: { BazarrUrl: 'http://bazarr' } }],
  ['tag links', { config: { ArrTagsShowAsLinks: true } }, { config: { ArrTagsShowAsLinks: false } }],
  ['the tags\' prefix', { config: { ArrTagsPrefix: 'JE Arr Tag: ' } }, { config: { ArrTagsPrefix: 'Other: ' } }],
  ['which tags are links', { config: { ArrTagsLinksFilter: '' } }, { config: { ArrTagsLinksFilter: 'drama' } }],
  ['which tags are not', { config: { ArrTagsLinksHideFilter: '' } }, { config: { ArrTagsLinksHideFilter: 'anime' } }],
];
const values = ({ config = {}, settings = {} }) => ({ config, settings });
const both = (a, b) => ({ config: { ...a.config, ...b.config }, settings: { ...a.settings, ...b.settings } });

for (const [what, before, after, more] of CHANGES) {
  test(`an open details page follows: ${what}`, async t => {
    const then = both(values(before), values(after));
    const h = await open(t, { ...more, ...before }), first = seen(h), second = seen(await open(t, { ...more, ...then }));
    assert.notDeepEqual(first, second, 'the setting makes a difference on this page');
    const back = { ...after, config: Object.fromEntries(Object.keys(after.config ?? {}).map(key => [key, before.config[key]])), settings: Object.fromEntries(Object.keys(after.settings ?? {}).map(key => [key, before.settings[key]])) };
    for (const [change, expected, when] of [[after, second, 'changed'], [back, first, 'changed back'], [after, second, 'changed again']]) {
      h.change(change); await settle();
      assertSame(seen(h), expected, when);
    }
  });
}

// What one setting cannot show: everything at once, and what is on the page meanwhile.
const OFF = {
  config: { ShowReleaseDates: false, ElsewhereEnabled: false, ShowReviews: false, ShowUserReviews: false, ShowAnilistReviews: false, ShowAwards: false, MdblistRatingsEnabled: false, DoesTheDogDieEnabled: false,
    LetterboxdEnabled: false, ArrLinksEnabled: false, ArrTagsShowAsLinks: false },
  settings: { showWatchProgress: false, showFileSizes: false, showItemBitrate: false, showAudioLanguages: false }
};
/** What a page has besides the page itself: dialogs kept for later, styles, and what waits for something to happen. */
const around = h => [...[...h.document.body.children].filter(element => element !== h.page).map(element => `body: ${element.id || element.className}`),
  ...[...h.document.head.children].map(element => `head: ${element.id || element.localName}`), ...h.waiting()].sort();

/** What is only got ready once the browser is idle has been. */
const later = () => settle(2001);

test('everything switched off leaves nothing behind, and everything switched on again is there once', async t => {
  const fresh = await open(t, both(everything, OFF)), full = await open(t), h = await open(t);
  await later();
  const on = { config: Object.fromEntries(Object.keys(OFF.config).map(key => [key, h.JE.pluginConfig[key]])), settings: Object.fromEntries(Object.keys(OFF.settings).map(key => [key, h.JE.currentSettings[key]])) };
  for (let time = 0; time < 2; time++) {
    h.change(OFF); await settle();
    assertSame(seen(h), seen(fresh), 'off');
    assert.deepEqual(around(h), around(fresh));
    h.change(on); await later();
    assertSame(seen(h), seen(full), 'on');
    assert.deepEqual(around(h), around(full));
  }
});

test('while newer answers are on their way, what was shown stays where it is', async t => {
  let slow = null;
  const h = await open(t, { answer: async path => { if (slow) await slow.promise; return answerTo(path); }, settings: { showItemBitrate: true } });
  const before = seen(h), parts = [...h.page.querySelectorAll('.streaming-lookup-container, .tmdb-reviews-section, .je-awards-section, .je-ddd-section, .je-mdblist-ratings-section, .mediaInfoItem-releaseDate')];
  assert.equal(parts.length, 6);
  slow = deferred();
  h.change({ answers: true }); await settle();
  assertSame(seen(h), before, 'asked');
  slow.resolve(); await settle();
  assertSame(seen(h), before, 'answered');
});

test('a title without ratings, awards and warnings gets no gap on its open page', async t => {
  const none = /mdblist|awards|\/ddd\//, late = async path => { await settle(100); return none.test(path) ? { Found: false, Confirmed: true, Wins: 0, Nominations: 0, Awards: [], Ratings: [], Topics: [] } : answerTo(path); };
  const switches = { ShowAwards: false, MdblistRatingsEnabled: false, DoesTheDogDieEnabled: false }, h = await open(t, { answer: late, config: switches });
  await settle(500); h.JE.initialized = true;
  const gaps = () => [...h.page.querySelectorAll('.je-mdblist-ratings-section, .je-awards-section, .je-ddd-section')].filter(part => part.style.visibility === 'hidden').length;
  h.change({ config: { ShowAwards: true, MdblistRatingsEnabled: true, DoesTheDogDieEnabled: true } }); await settle(20);
  assert.equal(gaps(), 0, 'asked for the first time'); await settle(500); assert.equal(gaps(), 0);
  h.change({ answers: true }); await settle(20);
  assert.equal(gaps(), 0, 'asked again'); await settle(500); assert.equal(gaps(), 0);
});

test('another language: every part has its words, once', async t => {
  const german = key => `${key} (de)`, fresh = await open(t, { words: german }), h = await open(t);
  assert.notDeepEqual(seen(h), seen(fresh));
  h.JE.t = german;
  h.change({ words: true }); await settle();
  assertSame(seen(h), seen(fresh), 'in German');
});

test('another user: the page is what their settings say', async t => {
  const theirs = { showFileSizes: false, showWatchProgress: true, watchProgressMode: 'time', showAudioLanguages: false, showItemBitrate: true, itemBitrateMode: 'video', reviewsExpandedByDefault: true, contentWarningsExpanded: true };
  const fresh = await open(t, { settings: theirs }), h = await open(t);
  h.signIn('user-b', theirs); await settle();
  assertSame(seen(h), seen(fresh), 'theirs');
  assert.deepEqual(around(h), around(fresh));
});

test('whoever leaves while the page still asks for things: nothing that ends with it is told to the next person', async t => {
  const waiting = [], said = [], h = await open(t, { answer: () => new Promise((_resolve, reject) => { waiting.push(reject); }) });
  h.allowConsoleError(/ended with the sign-in/); // the console may know
  h.JE.toast = text => said.push(text);
  assert.ok(h.asked.some(path => path.includes('/arr/movie-instances')));
  const theirs = waiting.splice(0);
  h.signIn('user-b');
  for (const end of theirs) end(new DOMException('ended with the sign-in', 'AbortError'));
  await settle();
  assert.deepEqual(said, []);
});

test('a country chosen on another device is the one on this page, for services and release dates', async t => {
  const answer = async path => path.includes('/release_dates') ? { results: ['US', 'DE'].map((iso_3166_1, day) => ({ iso_3166_1, release_dates: [{ type: 4, release_date: `2025-03-0${day + 1}` }] })) } : answerTo(path);
  const h = await open(t, { answer }), dates = () => h.page.querySelector('.je-release-date-digital')?.textContent, before = seen(h), first = dates();
  h.change({ documents: ['elsewhere'], stored: { elsewhere: { Region: 'DE', Regions: [], Services: [] } } }); await settle();
  assert.notEqual(dates(), first);
  assert.equal(h.page.querySelectorAll('.streaming-lookup-container').length, 1);
  assert.doesNotMatch(h.page.querySelector('.streaming-lookup-container').textContent, /Netflix/);
  h.change({ documents: ['elsewhere'], stored: { elsewhere: null } }); await settle();
  assertSame(seen(h), before, 'back');
});

test('what somebody has open waits: the choice of services, a review being written, the triggers', async t => {
  const h = await open(t);
  const form = h.document.createElement('div'); form.className = 'je-review-form';
  h.page.querySelector('.tmdb-reviews-section').append(form);
  const modal = h.document.createElement('div'); modal.className = 'je-ddd-modal'; h.document.body.append(modal);
  await later();
  const choice = h.document.getElementById('streaming-settings-modal'); assert.ok(choice, 'the dialog of the services'); choice.style.display = 'flex'; choice.append(h.document.createElement('input'));
  h.change(OFF); await settle();
  assert.ok(form.isConnected); assert.ok(modal.isConnected); assert.ok(choice.isConnected);
  assert.ok(h.page.querySelector('.je-ddd-section') && h.page.querySelector('.streaming-lookup-container'));
  assert.equal(h.page.querySelector('.je-awards-section'), null, 'the others go');
  form.remove(); modal.remove(); choice.style.display = 'none';
  h.change({ config: { ElsewhereEnabled: false, ShowReviews: false, DoesTheDogDieEnabled: false } }); await settle();
  assertSame(seen(h), seen(await open(t, both(everything, OFF))), 'closed');
});

test('the Hide button comes and goes with the settings of Hidden Content, and changes its words', async t => {
  const mine = { enabled: true, showHideButtons: true, showButtonDetails: true };
  const h = await open(t, { hidden: { getSettings: () => mine, isHidden: () => false } }), buttons = () => h.page.querySelectorAll('.je-detail-hide-btn');
  assert.equal(buttons().length, 1);
  for (const key of Object.keys(mine)) {
    mine[key] = false; h.window.dispatchEvent(new h.window.CustomEvent('je-hidden-content-changed')); await settle();
    assert.equal(buttons().length, 0, key);
    mine[key] = true; h.window.dispatchEvent(new h.window.CustomEvent('je-hidden-content-changed')); await settle();
    assert.equal(buttons().length, 1, key);
  }
  h.JE.t = key => `${key} (de)`; h.change({ words: true }); await settle();
  assert.deepEqual([...buttons()].map(button => button.title), ['hidden_content_hide_button (de)']);
});

test('Hide comes before Report issue, whichever of the two is ready first, and does not move when the other comes', async t => {
  const NAMES = { 'je-detail-hide-btn': 'Hide', 'jellyseerr-report-issue-icon': 'Report issue', btnMoreCommands: 'More' }, mine = { showHideButtons: true, showButtonDetails: true };
  for (const [id, first] of [['movie', 'Hide'], ['series', 'Hide'], ['movie', 'Report issue'], ['series', 'Report issue'], ['episode', 'the room for Report issue']]) {
    const series = deferred(), h = detailsPage(t, { ...everything, id, parts: [['jellyseerr/issue-reporter.js']], config: { JellyseerrEnabled: true, JellyseerrShowReportButton: true }, hidden: { getSettings: () => mine, isHidden: () => false } });
    const item = h.JE.helpers.getItemCached; h.JE.helpers.getItemCached = itemId => itemId === 'show' ? series.promise : item(itemId);
    const report = () => h.JE.jellyseerrIssueReporter.initialize(), hide = () => { mine.enabled = true; h.window.dispatchEvent(new h.window.CustomEvent('je-hidden-content-changed')); };
    const buttons = () => [...h.page.querySelectorAll('.mainDetailButtons > button')].map(button => button.style.visibility || (NAMES[button.className.split(' ').at(-1)] ?? button.className));
    mine.enabled = first === 'Hide';
    if (first !== 'Hide') report();
    await settle(); h.draw(); await settle();
    assert.deepEqual(buttons(), [first.startsWith('the room') ? 'hidden' : first, 'More'], `${id}: only ${first}`);
    if (first === 'Hide') report(); else hide();
    await settle();
    if (first.startsWith('the room')) { assert.deepEqual(buttons(), ['Hide', 'hidden', 'More'], `${id}: before the room too`); series.resolve({ Id: 'show', Type: 'Series', ProviderIds: { Tmdb: '77' } }); await settle(); }
    assert.deepEqual(buttons(), ['Hide', 'Report issue', 'More'], `${id}: ${first} first`);
  }
});

test('a TV remote reaches everything on the page that can be pressed', async t => {
  // Where the navigation of Jellyfin's remote stops (focusManager.js): these elements and nothing else.
  const REACHED = 'input, textarea, select, button, a, .focusable';
  const beyond = page => [...page.querySelectorAll('summary, [role="button"], [tabindex="0"]')].filter(control => !control.matches(REACHED)).map(control => control.className);
  const h = await open(t);
  assert.ok(h.page.querySelectorAll('summary').length >= 3, 'the reviews, the awards and the content warnings');
  assert.deepEqual(beyond(h.page), []);
  const waiting = await open(t, { answer: async path => path.includes('reviews') ? new Promise(() => {}) : answerTo(path) });
  assert.ok(waiting.page.querySelector('.tmdb-reviews-section summary'), 'the title of the reviews while they load');
  assert.deepEqual(beyond(waiting.page), []);
});

test('a TV remote does not stop at the room of what an outside service has yet to say, or has nothing to say about', async t => {
  // It asks whether something has a size, not whether it can be seen (focusManager.js), and stays where it was: nothing below is ever reached.
  const STOPS = ['input', 'textarea', 'select', 'button', 'a'].map(name => `${name}:not([tabindex="-1"])`).concat('.focusable').join();
  const never = new Promise(() => {}), OUTSIDE = /\/(awards|mdblist-ratings|ddd|tmdb)\//;
  const h = await open(t, { answer: path => OUTSIDE.test(path) ? never : Promise.resolve(answerTo(path)) });
  for (const part of ['.je-awards-section', '.je-mdblist-ratings-section', '.je-ddd-section', '.streaming-lookup-container > div']) {
    const room = h.page.querySelector(part); assert.equal(room.style.visibility, part === '.je-ddd-section' ? '' : 'hidden', part);
    assert.deepEqual([...room.querySelectorAll(STOPS)].map(stop => stop.className || stop.title), [], part);
  }
});
