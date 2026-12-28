// je-test: with admin-bare-1
import test from 'node:test';
import assert from 'node:assert/strict';
import { bootGenerated, settle, sharePage } from '../../helpers/admin-config-page.mjs';

// Saves of the settings page against what is stored: a list that did not load is unknown, not empty.

const USER_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const USER_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const failed = () => Promise.reject(Object.assign(new Error('Bad Gateway'), { status: 502 }));
const pending = () => new Promise(() => {});

const locales = () => ['en', 'de', 'fr'];
const cultures = () => [{ TwoLetterISOLanguageName: 'en', DisplayName: 'English' }, { TwoLetterISOLanguageName: 'de', DisplayName: 'German' }, { TwoLetterISOLanguageName: 'fr', DisplayName: 'French' }];
const LANGUAGES = [[/JellyfinEnhanced\/locales/, locales], [/Localization\/Cultures/, cultures]];
const answering = answers => r => answers.find(([pattern]) => pattern.test(r.url))?.[1](r);

/** The page these tests hand on; it read the languages when it started. */
const shown = sharePage({ ajax: answering(LANGUAGES) });
/** A new page, for the tests about what it reads when it starts and about lists that never come. */
async function newPage(t, options) {
  const h = bootGenerated(options);
  t.after(() => h.close());
  await h.ready();
  h.show();
  await settle(h.window, options.wait);
  return h;
}

/** The generated page, loaded from `saved`, with `answers` replying to the requests whose URL they match. */
async function page(t, { saved = {}, answers = [] } = {}, open = shown) {
  const h = await open(t, { saved, ajax: answering(answers), wait: 60 });
  h.window.JEAdmin.confirm = async () => true;
  /** Change a control as the administrator does (a browser sends input, then change). */
  h.edit = (id, value) => {
    const control = h.document.getElementById(id);
    if (typeof value === 'boolean') control.checked = value;
    else control.value = value;
    for (const type of ['input', 'change']) control.dispatchEvent(new h.window.Event(type, { bubbles: true }));
  };
  /** Save what changed (submitting the form does not wait), applying what waits for Apply. */
  h.submit = async () => {
    h.document.querySelector('#JellyfinEnhancedForm').dispatchEvent(new h.window.Event('submit', { bubbles: true, cancelable: true }));
    await settle(h.window, 120);
    if (h.document.getElementById('jeHeld').hidden) return;
    h.document.getElementById('jeApplyBtn').click();
    await settle(h.window, 120);
  };
  /** What the server holds after the last save. */
  h.lastPut = () => h.server.config;
  /** The names of the settings each save wrote. */
  h.saves = () => h.calls.patches.map(p => Object.keys(p.Changes).sort());
  h.posted = path => h.calls.ajax.filter(r => r.type === 'POST' && new URL(r.url).pathname === path).map(r => JSON.parse(r.data));
  return h;
}

const selectedMaintenance = { MaintenanceModeEnabled: true, MaintenanceModeAction: 'disable_accounts', MaintenanceModeAffectedUsers: JSON.stringify([USER_A]) };

for (const [what, answer] of [['failed to load', failed], ['has not answered yet', pending]]) {
  test(`with the maintenance user list that ${what}, a save keeps the stored selection and maintenance keeps its targets`, async t => {
    const h = await page(t, { saved: selectedMaintenance, answers: [[/MaintenanceMode\/Users/, answer]] }, answer === pending ? newPage : shown);
    assert.equal(h.document.getElementById('mmUsers_select').checked, true, 'the page shows "Select specific users"');
    assert.equal(h.document.querySelectorAll('.je-mm-user-cb').length, 0, 'no user boxes to read');
    h.edit('maintenanceModeMessage', 'Back at nine');
    await h.submit();
    assert.deepEqual(h.saves(), [['MaintenanceModeMessage']]);
    assert.equal(h.lastPut().MaintenanceModeAffectedUsers, JSON.stringify([USER_A]), 'not "[]", which means every non-administrator');
    assert.deepEqual(h.posted('/JellyfinEnhanced/MaintenanceMode/Enable').map(b => b.affectedUserIds), [[USER_A]]);
  });
}

test('control: with the user list loaded, a save stores the users ticked', async t => {
  const users = [{ id: USER_A, username: 'child', hasImage: false }, { id: USER_B, username: 'guest', hasImage: false }];
  const h = await page(t, { saved: selectedMaintenance, answers: [[/MaintenanceMode\/Users/, () => users]] });
  assert.deepEqual([...h.document.querySelectorAll('.je-mm-user-cb')].map(cb => [cb.value, cb.checked]), [[USER_A, true], [USER_B, false]]);
  h.document.querySelector(`.je-mm-user-cb[value="${USER_B}"]`).checked = true;
  h.document.querySelector(`.je-mm-user-cb[value="${USER_A}"]`).click();
  await h.submit();
  assert.equal(h.lastPut().MaintenanceModeAffectedUsers, JSON.stringify([USER_B]));
  assert.deepEqual(h.posted('/JellyfinEnhanced/MaintenanceMode/Enable').map(b => b.affectedUserIds), [[USER_B]]);
});

test('a user with a picture shows it in the maintenance list, from Jellyfin\'s present address', async t => {
  const h = await page(t, { saved: selectedMaintenance, answers: [[/MaintenanceMode\/Users/, () => [{ id: USER_A, username: 'child', hasImage: true }]]] });
  const picture = new URL(h.document.querySelector('.je-mm-user-cb').closest('label').querySelector('img').src);
  assert.deepEqual([picture.pathname, picture.search], ['/UserImage', `?userId=${USER_A}`]);
});

const customMovieRequests = {
  AutoMovieRequestEnabled: true, AutoMovieRequestQualityMode: 'custom',
  AutoMovieRequestCustomServerId: 2, AutoMovieRequestCustomProfileId: 7, AutoMovieRequestCustomRootFolder: '/movies4k',
};
const radarrServers = () => [{ id: 0, name: 'Radarr', is4k: false }, { id: 2, name: 'Radarr 4K', is4k: true }];
const radarrDetails = () => ({ profiles: [{ id: 7, name: 'UHD' }, { id: 8, name: 'HD' }], rootFolders: [{ path: '/movies' }, { path: '/movies4k' }] });
const autoMovie = put => [put.AutoMovieRequestCustomServerId, put.AutoMovieRequestCustomProfileId, put.AutoMovieRequestCustomRootFolder];

for (const [what, saved, answers] of [
  ['Seerr\'s server list failed', customMovieRequests, [[/jellyseerr\/radarr$/, failed]]],
  ['Seerr\'s server list has not answered', customMovieRequests, [[/jellyseerr\/radarr$/, pending]]],
  ['the server\'s profiles and folders failed', customMovieRequests, [[/jellyseerr\/radarr$/, radarrServers], [/jellyseerr\/radarr\/2$/, failed]]],
  ['the mode is not "Custom", so nothing was loaded', { ...customMovieRequests, AutoMovieRequestQualityMode: 'default' }, []],
]) {
  test(`when ${what}, a save keeps the stored automatic-request server, profile and folder`, async t => {
    const h = await page(t, { saved, answers }, answers.some(([, answer]) => answer === pending) ? newPage : shown);
    h.edit('showFileSizes', true);
    await h.submit();
    assert.deepEqual(h.saves(), [['ShowFileSizes']]);
    assert.deepEqual(autoMovie(h.lastPut()), [2, 7, '/movies4k']);
  });
}

test('control: with the lists loaded, a save stores what the selects show', async t => {
  const h = await page(t, { saved: customMovieRequests, answers: [[/jellyseerr\/radarr$/, radarrServers], [/jellyseerr\/radarr\/2$/, radarrDetails]] });
  assert.equal(h.document.getElementById('autoMovieRequestProfile').value, '7', 'the stored profile is shown');
  h.edit('autoMovieRequestProfile', '8');
  await h.submit();
  assert.deepEqual(autoMovie(h.lastPut()), [2, 8, '/movies4k']);
});

test('control: picking another server whose details fail stores that server with Seerr\'s default profile and folder', async t => {
  const h = await page(t, { saved: customMovieRequests, answers: [[/jellyseerr\/radarr$/, radarrServers], [/jellyseerr\/radarr\/2$/, radarrDetails], [/jellyseerr\/radarr\/0$/, failed]] });
  const server = h.document.getElementById('autoMovieRequestServer');
  server.value = '0';
  server.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  await settle(h.window, 40);
  await h.submit();
  assert.deepEqual(autoMovie(h.lastPut()), [0, 0, ''], 'the stored profile and folder belong to the other server');
});

test('when the language list fails, a save keeps the stored default language', async t => {
  const h = await page(t, { saved: { DefaultLanguage: 'de' }, answers: [[/JellyfinEnhanced\/locales/, failed], [/Localization\/Cultures/, cultures]] }, newPage);
  h.edit('showFileSizes', true);
  await h.submit();
  assert.deepEqual(h.saves(), [['ShowFileSizes']]);
  assert.equal(h.lastPut().DefaultLanguage, 'de');
});

test('when only the names of the languages fail, each language can be chosen by its code', async t => {
  const h = await page(t, { answers: [[/JellyfinEnhanced\/locales/, locales], [/Localization\/Cultures/, failed]] }, newPage);
  assert.deepEqual([...h.document.getElementById('DefaultLanguage').options].map(o => o.textContent), ['System Default', 'de', 'en', 'fr']);
  h.edit('DefaultLanguage', 'fr');
  await h.submit();
  assert.equal(h.lastPut().DefaultLanguage, 'fr');
});

test('when the language list arrives after the settings, the stored default language is shown and kept', async t => {
  let release;
  const late = new Promise(resolve => { release = resolve; });
  const h = await page(t, { saved: { DefaultLanguage: 'de' }, answers: [[/JellyfinEnhanced\/locales/, () => late.then(locales)], [/Localization\/Cultures/, cultures]] }, newPage);
  release();
  await settle(h.window, 40);
  const select = h.document.getElementById('DefaultLanguage');
  assert.equal(select.value, 'de');
  assert.deepEqual([...select.options].map(o => o.textContent), ['System Default', 'English', 'French', 'German'], 'each language once, by name');
  h.edit('showFileSizes', true);
  await h.submit();
  assert.deepEqual(h.saves(), [['ShowFileSizes']]);
  assert.equal(h.lastPut().DefaultLanguage, 'de');
});

test('control: with the language list in first, the admin\'s pick is saved', async t => {
  const h = await page(t, { saved: { DefaultLanguage: 'de' }, answers: LANGUAGES });
  const select = h.document.getElementById('DefaultLanguage');
  assert.equal(select.value, 'de');
  h.edit('DefaultLanguage', 'fr');
  await h.submit();
  assert.equal(h.lastPut().DefaultLanguage, 'fr');
});

const radarrInstances = count => JSON.stringify(Array.from({ length: count }, (_, i) => (
  { Name: 'Radarr ' + (i + 1), Url: 'http://radarr' + (i + 1) + '.test:7878', ApiKey: 'key-' + (i + 1), UrlMappings: '', Enabled: true })));

test('a page left open saves what was changed on it over what was saved elsewhere since it loaded', async t => {
  const h = await page(t, { saved: { RadarrInstances: radarrInstances(1), RadarrUrl: 'http://radarr1.test:7878', RadarrApiKey: 'key-1', ShowFileSizes: false, TMDB_API_KEY: 'tmdb-old' } });
  // Another tab, opened later, adds a Radarr instance and changes a key this page also shows.
  Object.assign(h.server.config, { RadarrInstances: radarrInstances(2), TMDB_API_KEY: 'tmdb-new' });
  h.edit('showFileSizes', true);
  await h.submit();
  const first = h.lastPut();
  assert.equal(first.ShowFileSizes, true, 'the change made on this page');
  assert.equal(first.RadarrInstances, radarrInstances(2), 'the instance added elsewhere stays');
  assert.equal(first.TMDB_API_KEY, 'tmdb-new', 'the key changed elsewhere stays');
  // The form still shows what it loaded; a second save from it reverts nothing either.
  h.edit('showFileSizes', false);
  await h.submit();
  const second = h.lastPut();
  assert.deepEqual([second.ShowFileSizes, second.RadarrInstances, second.TMDB_API_KEY], [false, radarrInstances(2), 'tmdb-new']);
});

test('control: a setting changed on this page and in another tab is asked about, and saved over it when confirmed', async t => {
  const h = await page(t, { saved: { TMDB_API_KEY: 'tmdb-old' } });
  const asked = [];
  h.window.JEAdmin.confirm = async message => { asked.push(message); return true; };
  h.server.config.TMDB_API_KEY = 'tmdb-elsewhere';
  h.edit('TMDB_API_KEY', 'tmdb-here');
  await h.submit();
  assert.equal(h.lastPut().TMDB_API_KEY, 'tmdb-here');
  assert.equal(asked.length, 2, 'to apply, and to overwrite');
  assert.match(asked[1], /Changed elsewhere since this page read it/);
  assert.doesNotMatch(asked.join(), /tmdb-(old|here|elsewhere)/, 'a key is named, never shown');
});

const BROADCAST = '/JellyfinEnhanced/MaintenanceMode/Broadcast';
const ENABLE = '/JellyfinEnhanced/MaintenanceMode/Enable';

test('applying a maintenance change while it is already on re-applies it but does not announce it again', async t => {
  const h = await page(t, { saved: { MaintenanceModeEnabled: true, MaintenanceModeAction: 'disable_remote' } });
  h.edit('maintenanceModeMessage', 'Back at nine');
  await h.submit();
  assert.deepEqual(h.posted(ENABLE).map(b => b.message), ['Back at nine'], 'the server still reconciles the window');
  assert.equal(h.posted(BROADCAST).length, 0);
});

test('control: turning maintenance on announces it once, and other saves while it is on touch neither', async t => {
  const h = await page(t, { saved: { MaintenanceModeEnabled: false, MaintenanceModeAction: 'disable_remote' } });
  h.edit('maintenanceModeEnabled', true);
  await h.submit();
  assert.deepEqual([h.posted(ENABLE).length, h.posted(BROADCAST).length], [1, 1]);
  h.edit('showFileSizes', true);
  await h.submit();
  assert.deepEqual(h.saves(), [['MaintenanceModeEnabled'], ['ShowFileSizes']]);
  assert.deepEqual([h.posted(ENABLE).length, h.posted(BROADCAST).length], [1, 1]);
});

test('when Jellyfin could not switch off every account, the page says so, and the others are still told', async t => {
  const h = await page(t, { saved: { MaintenanceModeEnabled: false, MaintenanceModeAction: 'disable_accounts' }, answers: [[/MaintenanceMode\/Enable/, () => ({ success: false })]] });
  h.edit('maintenanceModeEnabled', true);
  await h.submit();
  assert.deepEqual([h.posted(ENABLE).length, h.posted(BROADCAST).length], [1, 1]);
  assert.match(h.document.getElementById('jeChangesBar').textContent, /maintenance mode could not be switched to match them/);
});

const statusRequests = h => h.calls.ajax.filter(r => /mdblist-ratings\/account-status/.test(r.url)).map(r => r.url);

test('the MDBList status check sends no key when the key is the saved one (the server uses the saved key)', async t => {
  const h = await page(t, { saved: { MdblistRatingsEnabled: true, MdblistApiKey: 'mdb-saved-secret' } });
  h.document.getElementById('checkMdblistStatusBtn').click();
  await settle(h.window, 20);
  const urls = statusRequests(h);
  assert.ok(urls.length >= 3, 'the status dashboard, the check on page load and the button');
  for (const url of urls) assert.doesNotMatch(url, /apiKey|mdb-saved-secret/);
});

test('control: a typed key that is not saved yet is still the one checked', async t => {
  const h = await page(t, { saved: { MdblistRatingsEnabled: true, MdblistApiKey: 'mdb-saved-secret' } });
  h.document.getElementById('mdblistApiKey').value = 'mdb-new-key';
  h.document.getElementById('checkMdblistStatusBtn').click();
  await settle(h.window, 20);
  const sent = h.calls.ajax.filter(r => /mdblist-ratings\/account-status/.test(r.url)).at(-1);
  assert.deepEqual({ ...sent.headers }, { 'X-Arr-ApiKey': 'mdb-new-key' });
  assert.doesNotMatch(sent.url, /mdb-new-key/, 'addresses end up in logs');
});

test('switching automatic requests to Custom shows the stored server, profile and folder, and a save keeps them', async t => {
  const saved = { ...customMovieRequests, AutoMovieRequestQualityMode: 'default' };
  const h = await page(t, { saved, answers: [[/jellyseerr\/radarr$/, radarrServers], [/jellyseerr\/radarr\/2$/, radarrDetails]] });
  const mode = h.document.getElementById('autoMovieRequestQualityMode');
  mode.value = 'custom';
  mode.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  await settle(h.window, 60);
  assert.deepEqual(['autoMovieRequestServer', 'autoMovieRequestProfile', 'autoMovieRequestRootFolder'].map(id => h.document.getElementById(id).value), ['2', '7', '/movies4k']);
  await h.submit();
  assert.deepEqual(autoMovie(h.lastPut()), [2, 7, '/movies4k']);
});

test('a region picked before the full region list arrives stays picked, and a save stores it', async t => {
  const h = bootGenerated({ saved: { DEFAULT_REGION: 'US' } });
  t.after(() => h.close());
  await h.ready();
  let release;
  const empty = { ok: true, status: 200, json: async () => ({}), text: async () => '' };
  h.window.fetch = async url => /regions\.txt/.test(String(url))
    ? new Promise(resolve => { release = () => resolve({ ok: true, status: 200, text: async () => 'US\tUnited States\nDE\tGermany\nPT\tPortugal\n' }); })
    : empty;
  h.show();
  await settle(h.window, 60);
  const region = h.document.getElementById('DEFAULT_REGION');
  assert.equal(region.value, 'US');
  region.value = 'DE';
  region.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  assert.equal(typeof release, 'function', 'the region list was requested');
  release();
  await settle(h.window, 60);
  assert.ok(h.document.querySelector('#DEFAULT_REGION option[value="PT"]'), 'the full list arrived');
  assert.equal(region.value, 'DE');
  h.document.querySelector('#JellyfinEnhancedForm').dispatchEvent(new h.window.Event('submit', { bubbles: true, cancelable: true }));
  await settle(h.window, 120);
  assert.equal(h.server.config.DEFAULT_REGION, 'DE');
});

test('the TMDB key test sends the key in a header, not in the address Jellyfin and proxies log', async t => {
  const h = await page(t, { saved: { TMDB_API_KEY: 'tmdb-secret-key' }, answers: [[/tmdb\/validate/, () => ({ ok: true })]] });
  h.document.querySelector('.testTmdbBtn').dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await settle(h.window, 60);
  const request = h.calls.ajax.find(r => /tmdb\/validate/.test(r.url));
  assert.ok(request, 'the key was tested');
  assert.doesNotMatch(request.url, /tmdb-secret-key/);
  assert.equal(request.headers?.['X-Arr-ApiKey'], 'tmdb-secret-key');
});
