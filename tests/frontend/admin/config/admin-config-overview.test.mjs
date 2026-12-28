// The Overview of the settings page: whether the colour and words of a service or feature are true for the state it is in,
// and whether a press on it leads to where it is set (client/src/admin/config/page/service-status.ts and overview-cards.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { settle, sharePage } from '../../helpers/admin-config-page.mjs';
import { advance, until } from '../../helpers/runtime/clock.mjs';

const shown = sharePage();
const STATE = /je-state-(\w+)/;
const says = (element, detail) => element && `${STATE.exec(element.className)[1]}: ${element.querySelector(detail).textContent}`;
const card = (h, id) => h.document.querySelector(`#je-service-dashboard [data-status-id="${id}"]`);
const service = (h, id) => says(card(h, id), '.je-service-detail');
const refused = status => Object.assign(new Error(`${status}`), { status, json: async () => ({ message: 'refused' }) });
/** Types a value into a field, and leaves it. */
function type(h, field, value) {
  if (typeof field === 'string') field = h.document.getElementById(field);
  field.value = value;
  for (const event of ['input', 'change']) field.dispatchEvent(new h.window.Event(event, { bubbles: true }));
}

test('the TMDB card says what the last test of its key said', async t => {
  let valid = false;
  const h = await shown(t, { ajax: ({ url }) => { if (!url.includes('/tmdb/validate')) return undefined; if (valid) return { ok: true }; throw refused(401); } });
  h.window.console.error = () => {};
  const press = async () => { h.document.querySelector('.testTmdbBtn').click(); await settle(h.window, 60); };
  assert.equal(service(h, 'tmdb'), 'off: No API key');
  type(h, 'TMDB_API_KEY', 'first');
  await advance(700);
  assert.equal(service(h, 'tmdb'), 'pending: Configured, not yet verified');
  await press();
  assert.match(service(h, 'tmdb'), /^error: /);
  type(h, 'TMDB_API_KEY', 'second');
  await advance(700);
  assert.equal(service(h, 'tmdb'), 'pending: Configured, not yet verified', 'that was about the key before');
  valid = true;
  await press();
  assert.equal(service(h, 'tmdb'), 'ok: API key valid');
});

/** The services whose key is tested in the page: their card, their field, the button, the mark beside it, and what the server is asked. */
const TESTED = [
  { id: 'tmdb', key: '#TMDB_API_KEY', button: '#tmdbStatusIndicator ~ .testTmdbBtn', mark: '#tmdbStatusIndicator', asks: '/tmdb/validate' },
  { id: 'seerr', key: '#JellyseerrApiKey', button: '#testJellyseerrBtn', mark: '#jellyseerrStatusIndicator', asks: '/jellyseerr/validate' },
  { id: 'sonarr:http://sonarr.test', key: '#sonarrInstancesList .arr-instance-apikey', button: '#sonarrInstancesList .arr-instance-test', mark: '#sonarrInstancesList .arr-instance-status', asks: '/arr/validate/sonarr' },
];
const setUp = key => ({ TMDB_API_KEY: key, JellyseerrEnabled: true, JellyseerrUrls: 'http://seerr.test', JellyseerrApiKey: key, SonarrInstances: JSON.stringify([{ Name: 'TV', Url: 'http://sonarr.test', ApiKey: key, Enabled: true }]) });
const UNTESTED = 'pending: Configured, not yet verified';

for (const { id, key, button, mark, asks } of TESTED) {
  test(`${id}: a key entered while the one before it is tested gets nothing of the answer`, async t => {
    let finish;
    const h = await shown(t, { saved: setUp('first'), ajax: ({ url }) => (url.includes(asks) ? new Promise((resolve, reject) => { finish = { resolve, reject }; }) : undefined) });
    h.window.console.error = () => {};
    const $ = selector => h.document.querySelector(selector);
    for (const answer of [() => finish.resolve({ ok: true }), () => finish.reject(refused(401))]) {
      $(button).click();
      await settle(h.window);
      type(h, $(key), $(key).value + '-other');
      await advance(700);
      answer();
      await settle(h.window, 60);
      assert.deepEqual([service(h, id), $(mark).textContent, $('.jea-dialog-body')?.textContent], [UNTESTED, '', undefined]);
      assert.equal($(button).disabled, false, 'it can be tested now');
    }
  });
}

for (const { id, key, button, mark, asks } of TESTED) {
  for (const [stored, tried] of [['right', 'wrong'], ['wrong', 'right']]) {
    test(`${id}: what the test of a ${tried} key said goes with the key when it is discarded`, async t => {
      const h = await shown(t, { saved: setUp(stored), ajax: ({ url, headers }) => { if (!url.includes(asks)) return undefined; if (headers['X-Arr-ApiKey'] === 'right') return { ok: true }; throw refused(401); } });
      h.window.console.error = () => {};
      const $ = selector => h.document.querySelector(selector);
      const state = () => [$(key).value, service(h, id), $(mark).textContent];
      const kept = () => Object.entries(h.window.localStorage).filter(([name]) => name.startsWith('je_conn_test_')).flat().join(' ');
      type(h, $(key), tried);
      await advance(700);
      $(button).click();
      await settle(h.window, 60);
      assert.match(service(h, id), tried === 'right' ? /^ok: / : /^error: /);
      assert.doesNotMatch(kept(), /right|wrong/, 'whoever uses this browser next reads no key');
      h.document.getElementById('jeDiscardBtn').click();
      await settle(h.window, 60);
      assert.deepEqual(state(), [stored, UNTESTED, ''], 'after Discard');
      // The page keeps an answer for five minutes, the browser for good.
      await advance(6 * 60_000);
      h.show();
      await settle(h.window, 60);
      assert.deepEqual(state(), [stored, UNTESTED, ''], 'when the page is opened again');
    });
  }

  test(`${id}: what the test of a key said is still there once the key is applied, also when the page is opened again`, async t => {
    const h = await shown(t, { saved: setUp('before'), ajax: ({ url }) => (url.includes(asks) ? { ok: true } : undefined) });
    h.window.JEAdmin.confirm = async () => true;
    const $ = selector => h.document.querySelector(selector);
    type(h, $(key), 'right');
    await advance(700);
    $(button).click();
    await settle(h.window, 60);
    h.document.getElementById('jeApplyBtn').click();
    await until(() => JSON.stringify(h.server.config).includes('"right') || JSON.stringify(h.server.config).includes('\\"right'), 'the key was stored');
    await settle(h.window, 60);
    assert.match(service(h, id), /^ok: (API key valid|Connected)$/);
    assert.equal($(mark).textContent, 'check_circle');
    await advance(6 * 60_000);
    h.show();
    await settle(h.window, 60);
    assert.match(service(h, id), /^ok: Last tested /);
  });
}

test('an answer an older version kept says nothing about the TMDB key: it does not say which key it was about', async t => {
  const h = await shown(t, { saved: setUp('right'), prepare: window => window.localStorage.setItem('je_conn_test_tmdb', JSON.stringify({ status: 'error', at: Date.UTC(2026, 3, 20) })) });
  assert.equal(service(h, 'tmdb'), UNTESTED);
});

const USAGE = [
  { id: 'mdblist', on: 'MdblistRatingsEnabled', key: 'MdblistApiKey', field: 'mdblistApiKey', asks: '/mdblist-ratings/account-status', answer: { RateLimitRemaining: 900, RateLimit: 1000 }, left: /^ok: 900 \/ 1,000 left today/ },
  // Without `refresh` the server only says what it knows already, which is nothing: a key it never used.
  { id: 'ddd', on: 'DoesTheDogDieEnabled', key: 'DoesTheDogDieApiKey', field: 'doesTheDogDieApiKey', asks: '/ddd/usage?refresh=true', answer: { RemainingMonth: 900, LimitMonth: 1000 }, left: /^ok: 900 \/ 1,000 left this month/ },
];
/** What the server says without having asked the service. */
const known = url => (url.endsWith('/ddd/usage') ? { RemainingMonth: null, LimitMonth: null } : undefined);
for (const { id, on, key, field, asks, answer, left } of USAGE) {
  test(`the ${id} card is no failure while the service is switched off`, async t => {
    const h = await shown(t, { wait: 120, saved: { [on]: false, [key]: 'key' }, ajax: ({ url }) => { if (url.includes(asks)) throw refused(502); return known(url); } });
    assert.equal(service(h, id), 'off: Disabled');
  });

  test(`the ${id} card stays a failure until another key is stored, asks again then and leaves an older answer out`, async t => {
    let server, older;
    const h = await shown(t, { wait: 120, saved: { [on]: true, [key]: 'wrong' }, ajax: ({ url }) => {
      if (!url.includes(asks)) return known(url);
      if (server?.config[key] === 'right') return answer;
      if (older) return new Promise((_, reject) => { older = () => reject(refused(502)); });
      throw refused(502);
    } });
    server = h.server;
    const look = () => h.document.getElementById('metadataIconsEnabled').click();
    assert.match(service(h, id), /^error: /);
    await advance(61_000);
    look();
    await advance(1000);
    assert.match(service(h, id), /^error: /, 'a minute later');
    // The next look is still on its way when the right key is stored.
    older = true;
    await advance(61_000);
    look();
    await until(() => typeof older === 'function', 'it asked once more');
    type(h, field, 'right');
    h.window.JEAdmin.confirm = async () => true;
    h.document.getElementById('JellyfinEnhancedForm').dispatchEvent(new h.window.Event('submit', { bubbles: true, cancelable: true }));
    await settle(h.window, 60);
    h.document.getElementById('jeApplyBtn').click();
    await until(() => server.config[key] === 'right', 'the key was stored');
    await until(() => left.test(service(h, id)), () => service(h, id));
    older();
    await settle(h.window);
    assert.match(service(h, id), left);
  });
}

for (const { id, on, key, field, asks, answer, left } of USAGE) {
  test(`the ${id} card is no failure while the first key waits for Apply, and asks once it is stored`, async t => {
    let server;
    const h = await shown(t, { wait: 120, saved: { [on]: true, [key]: '' }, ajax: ({ url }) => {
      if (server?.config[key] === 'right') return url.includes(asks) ? answer : known(url);
      if (/\/account-status|\/ddd\/usage/.test(url)) throw refused(503);
      return undefined;
    } });
    server = h.server;
    type(h, field, 'right');
    h.document.getElementById('metadataIconsEnabled').click(); // the cards are looked at again
    await until(() => !/missing/.test(service(h, id)), () => service(h, id));
    await settle(h.window, 60);
    assert.equal(service(h, id), UNTESTED);
    h.window.JEAdmin.confirm = async () => true;
    await advance(700);
    h.document.getElementById('jeApplyBtn').click();
    await until(() => left.test(service(h, id)), () => service(h, id));
  });
}

for (const { id, on, key, asks, answer, left } of USAGE) {
  test(`the ${id} card asks again when another key was stored while the page was away`, async t => {
    let server;
    const h = await shown(t, { wait: 120, saved: { [on]: true, [key]: 'wrong' }, ajax: ({ url }) => {
      if (!url.includes(asks)) return known(url);
      if (server?.config[key] === 'right') return answer;
      throw refused(502);
    } });
    server = h.server;
    assert.match(service(h, id), /^error: /);
    const asked = () => h.calls.ajax.filter(({ url }) => url.includes(asks)).length;
    const before = asked();
    h.show();
    await settle(h.window, 120);
    // (MDBList's own box asks each time the page is opened.)
    assert.equal(asked() - before, id === 'mdblist' ? 1 : 0, 'the same key is not asked about again');
    server.config[key] = 'right';
    h.show();
    await settle(h.window, 120);
    assert.match(service(h, id), left);
  });
}

/** The mark and the words beside MDBList's box. */
const beside = h => ['mdblistStatusIndicator', 'mdblistStatusLine'].map(id => h.document.getElementById(id).textContent.trim());
/** MDBList with this key stored: every other key is refused, once `answer` is let go when it is given. */
const mdblist = (t, stored, answer) => shown(t, { wait: 120, saved: { MdblistRatingsEnabled: true, MdblistApiKey: stored }, ajax: ({ url, headers }) => {
  if (!url.includes('/mdblist-ratings/account-status')) return undefined;
  if (stored && !headers?.['X-Arr-ApiKey']) return { RateLimitRemaining: 900, RateLimit: 1000 };
  return Promise.resolve(answer).then(() => { throw refused(502); });
} });
const check = async (h, key) => {
  type(h, 'mdblistApiKey', key);
  await advance(700);
  h.document.getElementById('checkMdblistStatusBtn').click();
  await settle(h.window, 60);
};

test('what was said beside the box of MDBList goes with the key when that is discarded', async t => {
  const h = await mdblist(t, '');
  await check(h, 'tried');
  assert.equal(beside(h)[0], 'error');
  h.document.getElementById('jeDiscardBtn').click();
  await settle(h.window, 60);
  assert.deepEqual(beside(h), ['', '']);
});

test('a late answer about a discarded MDBList key does not count for the stored one', async t => {
  let finish;
  const h = await mdblist(t, 'right', new Promise(resolve => { finish = resolve; }));
  await check(h, 'tried');
  h.document.getElementById('jeDiscardBtn').click();
  await settle(h.window, 60);
  const right = beside(h);
  assert.equal(right[0], 'check_circle');
  finish();
  await settle(h.window, 60);
  assert.deepEqual(beside(h), right);
  type(h, 'mdblistApiKey', 'another');
  await advance(700);
  assert.deepEqual(beside(h), ['', ''], 'nor what is said about the stored one for the next');
});

test('the DoesTheDogDie card is not green while nothing is known about its key', async t => {
  const h = await shown(t, { wait: 120, saved: { DoesTheDogDieEnabled: true, DoesTheDogDieApiKey: 'key' }, ajax: ({ url }) => (url.includes('/ddd/usage') ? { RemainingMonth: null, LimitMonth: null } : undefined) });
  assert.equal(service(h, 'ddd'), 'pending: Key set \u00b7 usage not measured yet');
});

const WAITS = 'pending: Configured, not yet verified';
for (const [field, value, id, saved, before, after] of [
  ['mdblistApiKey', 'k', 'mdblist', { MdblistRatingsEnabled: true }, 'warn: Enabled but API key missing', WAITS],
  ['doesTheDogDieApiKey', 'k', 'ddd', { DoesTheDogDieEnabled: true }, 'warn: Enabled but API key missing', WAITS],
  ['bazarrUrl', 'http://bazarr.test', 'bazarr', {}, null, 'ok: URL configured'],
  ['bazarrUrlMappings', 'http://jellyfin.test|http://bazarr.test', 'bazarr', {}, null, 'warn: Only URL mappings set'],
  ['shokoUrl', 'http://shoko.test', 'shoko', {}, null, 'warn: API key missing'],
  ['shokoApiKey', 'k', 'shoko', { ShokoUrl: 'http://shoko.test' }, 'warn: API key missing', 'ok: URL and API key configured'],
  ['reviewTranslationUrl', 'http://translate.test', 'translate', { ReviewTranslationEnabled: true }, 'warn: Server URL missing', 'ok: Server URL set'],
  ['LeavingSoonMaintainerrUrl', 'http://maintainerr.test', 'maintainerr', { LeavingSoonMaintainerrEnabled: true }, 'off: Not set up', 'warn: Address not saved yet'],
  ['ReclaimerrUrl', 'http://reclaimerr.test', 'maintainerr', { ReclaimerrEnabled: true }, 'off: Not set up', 'warn: Address not saved yet'],
]) {
  test(`the ${id} card says what is typed into ${field} before it is applied`, async t => {
    const h = await shown(t, { wait: 120, saved });
    assert.equal(service(h, id), before);
    type(h, field, value);
    await advance(200);
    assert.equal(service(h, id), after);
  });
}

/** Presses a card or row and says where it led: the tab, and what is flashed there. */
async function press(h, element) {
  element.click();
  await advance(60);
  const [target] = h.document.querySelectorAll('.je-jump-flash');
  return { tab: h.document.querySelector('.jellyfin-tab-content.active')?.id, target };
}
const instances = (name, on = true) => JSON.stringify([{ Name: name, Url: `http://${name}.test`, ApiKey: 'k', Enabled: on }]);
const ALL_ON = {
  TMDB_API_KEY: 'k', JellyseerrEnabled: true, JellyseerrUrls: 'http://seerr.test', JellyseerrApiKey: 'k', SonarrInstances: instances('sonarr'), RadarrInstances: instances('radarr'),
  BazarrUrl: 'http://bazarr.test', ShokoUrl: 'http://shoko.test', ShokoApiKey: 'k', MdblistRatingsEnabled: true, MdblistApiKey: 'k', DoesTheDogDieEnabled: true, DoesTheDogDieApiKey: 'k',
  ShowAnilistReviews: true, ReviewTranslationEnabled: true, ReviewTranslationUrl: 'http://translate.test', LeavingSoonMaintainerrEnabled: true, LeavingSoonMaintainerrUrl: 'http://maintainerr.test',
};
/** Each service's card: the tab it leads to, and the field that is shown there. */
const LEADS = {
  tmdb: 'services TMDB_API_KEY--mirror', seerr: 'seerr jellyseerrEnabled', 'sonarr:http://sonarr.test': 'arr sonarrInstancesList', 'radarr:http://radarr.test': 'arr radarrInstancesList',
  bazarr: 'arr bazarrUrl', shoko: 'arr shokoUrl', maintainerr: 'arr LeavingSoonMaintainerrUrl', mdblist: 'services mdblistApiKey--mirror', ddd: 'services doesTheDogDieApiKey--mirror',
  anilist: 'services showAnilistReviews--mirror', translate: 'elsewhere reviewTranslationUrl',
};
for (const [when, saved, leads] of [
  ['that is set up', ALL_ON, LEADS],
  ['whose key is missing', { ...ALL_ON, MdblistApiKey: '', DoesTheDogDieApiKey: '', ReviewTranslationUrl: '' }, { mdblist: LEADS.mdblist, ddd: LEADS.ddd, translate: LEADS.translate }],
  // What belongs to a switch is hidden while it is off: the switch is where to begin.
  ['that is switched off', { ...ALL_ON, JellyseerrEnabled: false, MdblistRatingsEnabled: false, DoesTheDogDieEnabled: false, LeavingSoonMaintainerrEnabled: false },
    { seerr: LEADS.seerr, mdblist: 'services mdblistRatingsEnabled--mirror', ddd: 'services doesTheDogDieEnabled--mirror', maintainerr: 'arr LeavingSoonMaintainerrEnabled' }],
  ['that was never set up', { MdblistRatingsEnabled: false, DoesTheDogDieEnabled: false, LeavingSoonMaintainerrEnabled: false },
    { tmdb: LEADS.tmdb, mdblist: 'services mdblistRatingsEnabled--mirror', ddd: 'services doesTheDogDieEnabled--mirror', maintainerr: 'arr LeavingSoonMaintainerrEnabled' }],
]) {
  test(`a press on the card of a service ${when} shows where it is set`, async t => {
    const h = await shown(t, { wait: 120, saved });
    const wrong = [];
    for (const [id, lead] of Object.entries(leads)) {
      const [tab, field] = lead.split(' ');
      const at = await press(h, card(h, id));
      const there = h.document.getElementById(field);
      if (at.tab !== tab || !at.target?.contains(there) || !at.target.closest(`#${tab}`) || at.target.closest('.jea-dep-hidden')) wrong.push(`${id}: ${at.tab} ${at.target?.id || at.target?.querySelector('[id]')?.id}`);
      await advance(3100);                            // the flash is over
    }
    assert.deepEqual(wrong, []);
  });
}

const row = (h, name) => [...h.document.querySelectorAll('#je-features-dashboard .je-feature-row')].find(r => r.querySelector('.je-feature-name').textContent === name);
const feature = (h, name) => says(row(h, name), '.je-feature-detail');
/** Each feature's row, and a setting of that feature: the row leads to the tab which has it. */
const SET_BY = {
  'Remove from Continue Watching': '#removeContinueWatchingEnabled', 'Media Tags': '#media-tags', 'Random Button': '#randomButtonEnabled', 'Custom Pause Screen': '#pauseScreenEnabled',
  'Age Rating on Playback Start': '#showPlaybackRatingBadge', 'Long press for 2x speed': '#longPress2xEnabled', 'Subtitle sync button': '#subtitleSyncButtonEnabled', 'Picture-in-Picture button': '#pipButtonEnabled',
  'Jump to last position button': '#jumpBackButtonEnabled', 'Auto-skip segments': '#autoSkipIntro', 'Tab-switch actions': '#autoPauseEnabled', Bookmarks: '#bookmarksEnabled', 'Hidden Content': '#hiddenContentEnabled',
  'Requests Page': '#downloadsPageEnabled', 'Calendar Page': '#calendarPageEnabled', 'Custom splash / branding': '#enableCustomSplashScreen', 'Elsewhere (streaming providers)': '#elsewhereEnabled',
  'Seerr integration': '#jellyseerrEnabled', 'Seerr detail-page link': '#jellyseerrShowDetailPageLink', 'Watchlist sync': '#syncJellyseerrWatchlist', '*arr detail-page links': '#arrLinksEnabled',
  '*arr Search & Manage': '#arrSearchEnabled', '*arr tags sync': '#arrTagsSyncEnabled',
};

test('a press on a feature\'s row leads to the tab which has its settings', async t => {
  const h = await shown(t);
  const names = [...h.document.querySelectorAll('#je-features-dashboard .je-feature-name')].map(name => name.textContent);
  assert.deepEqual(names.sort(), Object.keys(SET_BY).sort());
  const wrong = [];
  for (const [name, setting] of Object.entries(SET_BY)) {
    const { tab } = await press(h, row(h, name));
    const has = h.document.querySelector(setting).closest('.jellyfin-tab-content').id;
    if (tab !== has) wrong.push(`${name}: ${tab}, not ${has}`);
  }
  assert.deepEqual(wrong, []);
});

const USES_ARR = { CalendarPageEnabled: true, DownloadsPageEnabled: true, ArrLinksEnabled: true, ArrSearchEnabled: true, ArrTagsSyncEnabled: true };
const ON = 'on: Enabled', NO_ARR = 'warn: Enabled but no *arr instance is configured', NOTHING = 'warn: Enabled but neither Seerr nor *arr is configured';
const SEERR = { JellyseerrEnabled: true, JellyseerrUrls: 'http://seerr.test', JellyseerrApiKey: 'k' };
for (const [when, saved, requests, calendar, links, search, tags] of [
  ['with every instance switched off', { SonarrInstances: instances('sonarr', false), RadarrInstances: instances('radarr', false) }, NOTHING, NO_ARR, NO_ARR, NO_ARR, NO_ARR],
  ['with one of two switched on', { SonarrInstances: instances('sonarr', false), RadarrInstances: instances('radarr') }, ON, ON, ON, ON, ON],
  ['with Seerr alone', SEERR, ON, NO_ARR, NO_ARR, NO_ARR, NO_ARR],
  ['with Seerr set up but switched off', { ...SEERR, JellyseerrEnabled: false }, NOTHING, NO_ARR, NO_ARR, NO_ARR, NO_ARR],
  // A link to Bazarr needs nothing but its address.
  ['with Bazarr alone', { BazarrUrl: 'http://bazarr.test' }, NOTHING, NO_ARR, ON, NO_ARR, NO_ARR],
  ['with Shoko alone, which the calendar reads too', { ShokoUrl: 'http://shoko.test', ShokoApiKey: 'k' }, NOTHING, ON, NO_ARR, NO_ARR, NO_ARR],
]) {
  test(`what needs Sonarr or Radarr is told as working only while it can: ${when}`, async t => {
    const h = await shown(t, { saved: { ...USES_ARR, ...saved } });
    const now = ['Requests Page', 'Calendar Page', '*arr detail-page links', '*arr Search & Manage', '*arr tags sync'].map(name => feature(h, name));
    assert.deepEqual(now, [requests, calendar, links, search, tags]);
  });
}

/** Settings on which no other setting depends, and the rows that tell them. */
const TOLD_BY = {
  randomButtonEnabled: 'Random Button', pauseScreenEnabled: 'Custom Pause Screen', showPlaybackRatingBadge: 'Age Rating on Playback Start', longPress2xEnabled: 'Long press for 2x speed',
  subtitleSyncButtonEnabled: 'Subtitle sync button', pipButtonEnabled: 'Picture-in-Picture button', jumpBackButtonEnabled: 'Jump to last position button', autoPauseEnabled: 'Tab-switch actions',
};
/** What was entered is saved, or applied where it waits for that. */
const store = async h => {
  await advance(700);
  if (!h.document.getElementById('jeHeld').hidden) h.document.getElementById('jeApplyBtn').click();
  await settle(h.window, 60);
};
test('the row of a feature follows its switch as soon as that is stored', async t => {
  const h = await shown(t);
  const behind = [];
  for (const [id, name] of Object.entries(TOLD_BY)) {
    assert.match(feature(h, name), /^off: /, name);
    h.document.getElementById(id).click();
    await store(h);
    if (!feature(h, name).startsWith('on: ')) behind.push(name);
  }
  assert.deepEqual(behind, []);
});

test('the row of the Media Tags follows what their own tab stores', async t => {
  const h = await shown(t);
  assert.match(feature(h, 'Media Tags'), /^off: /);
  const detail = { type: 'saved', state: 'saved', values: { QualityTagsEnabled: true }, previous: { QualityTagsEnabled: false } };
  h.document.dispatchEvent(new h.window.CustomEvent('je-media-tags-store', { detail }));
  assert.equal(feature(h, 'Media Tags'), 'on: 1 tag type(s) enabled');
});

test('the Overview follows the address and key of Shoko, and the address of the translation, as soon as they are stored', async t => {
  const h = await shown(t, { saved: { CalendarPageEnabled: true, ReviewTranslationEnabled: true } });
  h.window.JEAdmin.confirm = async () => true;
  assert.deepEqual([feature(h, 'Calendar Page'), service(h, 'translate')], [NO_ARR, 'warn: Server URL missing']);
  for (const [id, value] of [['shokoUrl', 'http://shoko.test'], ['shokoApiKey', 'k'], ['reviewTranslationUrl', 'http://translate.test']]) type(h, id, value);
  await store(h);
  assert.equal(h.server.config.ShokoApiKey, 'k');
  assert.deepEqual([feature(h, 'Calendar Page'), service(h, 'shoko'), service(h, 'translate')], [ON, 'ok: URL and API key configured', 'ok: Server URL set']);
});

test('the watchlist row counts each direction, and none while Seerr is switched off', async t => {
  for (const name of ['AddRequestedMediaToWatchlist', 'SyncJellyseerrWatchlist', 'SyncJellyfinWatchlistToSeerr']) {
    const h = await shown(t, { saved: { ...SEERR, [name]: true } });
    assert.match(feature(h, 'Watchlist sync'), /^(on|warn): Enabled/, name);
    assert.equal(feature(await shown(t, { saved: { ...SEERR, JellyseerrEnabled: false, [name]: true } }), 'Watchlist sync'), 'off: Disabled', name);
  }
});
