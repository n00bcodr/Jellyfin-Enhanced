// Settings stored elsewhere while the settings page is open: in another tab, by another administrator, by the server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HARNESS_CACHE_KEY } from '../../helpers/admin-config-page.mjs';
import { bootConfigPage, shareConfigPage } from '../../helpers/config-page.mjs';
import { filled, instance } from '../../helpers/config-page-filled.mjs';
import { click, flip, holdReads, saved, typeInto } from '../../helpers/config-page-autosave.mjs';
import { openCopy } from '../../helpers/config-page-copies.mjs';
import { liveFixture } from '../../helpers/live.mjs';

const openShared = shareConfigPage({
    prepare(window) {
        const { live, change } = liveFixture();
        window.jeAdminTagsKey = HARNESS_CACHE_KEY;
        window.JellyfinEnhanced = { live };
        window.__jeLiveChange = change;
    },
});

function wrapLive(page, change) {
    const reads = { count: 0 };
    const read = page.window.ApiClient.getPluginConfiguration;
    page.window.ApiClient.getPluginConfiguration = (...args) => { reads.count++; return read(...args); };
    const tell = async (names) => { change({ config: names }); await page.settle(); };
    const elsewhere = async (changes) => { Object.assign(page.server.config, changes); await tell(Object.keys(changes)); };
    return Object.assign(page, { change, tell, elsewhere, reads, box: (id) => page.document.getElementById(id) });
}

/** The shared page with a loader that tells it of changes; `elsewhere(changes)` stores them as somebody else and has it told. */
async function open(t, stored = filled) {
    const page = await openShared(t, stored);
    return wrapLive(page, page.window.__jeLiveChange);
}

/** A fresh page, for tests that pass extra client globals, alter JEAdmin closures, or open another copy. */
async function openFresh(t, stored = filled, client = {}) {
    const { live, change } = liveFixture();
    const page = await bootConfigPage(t, stored, { globals: { jeAdminTagsKey: HARNESS_CACHE_KEY, JellyfinEnhanced: { live, ...client } } });
    return wrapLive(page, change);
}
/** Type without leaving the box. */
function type(page, id, value) {
    const box = page.box(id);
    box.focus();
    box.value = value;
    box.dispatchEvent(new page.window.Event('input', { bubbles: true }));
    return box;
}
const leaveBox = (page, box) => { box.dispatchEvent(new page.window.Event('change', { bubbles: true })); box.blur(); };
const card = (page, type) => page.document.querySelector(`#${type}InstancesList .arr-instance-card`);

test('a server that was started again and cannot read its settings file: the page says so and shows none of what stands in', async (t) => {
    const page = await open(t);
    page.window.console.error = () => {};
    const { ajax } = page.window.ApiClient;
    page.window.ApiClient.ajax = async (request) => {
        if (!/admin\/settings$/.test(request.url)) return ajax(request);
        throw Object.assign(new Error('400'), { status: 400, json: async () => ({ error: 'The file cannot be read.' }) });
    };
    t.after(() => { page.window.ApiClient.ajax = ajax; });
    await page.elsewhere({ MaintenanceModeMessage: 'Nobody typed this', ClearTranslationCacheTimestamp: -1 });
    assert.equal(page.box('je-probe-warning-msg').textContent, ': The file cannot be read.');
    assert.equal(page.box('maintenanceModeMessage').value, filled.MaintenanceModeMessage);
    await page.elsewhere({ MaintenanceModeMessage: 'Back at noon', ClearTranslationCacheTimestamp: 0 });
    assert.equal(page.box('maintenanceModeMessage').value, 'Back at noon');
    assert.equal(page.box('je-probe-warning').style.display, 'none');
});

test('what is stored elsewhere shows without a reload, and nothing else on the page is touched', async (t) => {
    const page = await open(t);
    let spinner = 0;
    page.window.Dashboard.showLoadingMsg = () => { spinner++; };
    const source = page.document.querySelector('[data-source-key]');
    const radarr = card(page, 'radarr');
    card(page, 'sonarr').open = true;
    const asked = page.document.activeElement;
    await page.elsewhere({
        ShowFileSizes: !filled.ShowFileSizes,
        MaintenanceModeEnabled: true,
        MaintenanceModeMessage: 'Back at noon',
        SonarrInstances: JSON.stringify([instance('Shows', 'http://sonarr:8989'), instance('Cartoons', 'http://toons:8989')]),
        AutoMovieRequestQualityMode: 'default',
    });
    assert.equal(page.box('showFileSizes').checked, !filled.ShowFileSizes);
    assert.equal(page.box('maintenanceModeEnabled').checked, true);
    assert.equal(page.box('maintenanceModeMessage').value, 'Back at noon');
    assert.equal(page.box('autoMovieRequestCustomSettings').style.display, 'none');
    assert.deepEqual([...page.document.querySelectorAll('#sonarrInstancesList .arr-instance-name')].map((name) => name.value), ['Shows', 'Cartoons']);
    assert.equal(card(page, 'sonarr').open, true, 'the card somebody is reading stays open');
    assert.equal(card(page, 'radarr'), radarr, 'a list whose setting did not change is not drawn again');
    assert.equal(page.document.querySelector('[data-source-key]'), source);
    assert.equal(page.document.activeElement, asked);
    assert.equal(spinner, 0);
    await saved(page);
    assert.deepEqual(page.patches, [], 'showing it stores nothing');
});

test('another key stored elsewhere: what the last test said was about the one before', async (t) => {
    const sonarr = (key) => ({ SonarrInstances: JSON.stringify([{ ...instance('Shows', 'http://sonarr:8989'), ApiKey: key }]) });
    const keys = (key) => ({ TMDB_API_KEY: key, JellyseerrEnabled: true, JellyseerrUrls: 'http://seerr:5055', JellyseerrApiKey: key, ...sonarr(key) });
    const page = await open(t, { ...filled, ...keys('first') });
    const { ajax } = page.window.ApiClient;
    page.window.ApiClient.ajax = (request) => (/\/validate/.test(request.url) ? Promise.resolve({ ok: true }) : ajax(request));
    const cards = ['tmdb', 'seerr', 'sonarr:http://sonarr:8989'];
    const said = () => cards.map((id) => page.document.querySelector(`#je-service-dashboard [data-status-id="${id}"] .je-service-detail`).textContent);
    for (const button of ['#tmdbStatusIndicator ~ .testTmdbBtn', '#testJellyseerrBtn', '#sonarrInstancesList .arr-instance-test']) await click(page, page.document.querySelector(button));
    assert.deepEqual(said(), ['API key valid', 'Connected', 'Connected']);
    await page.elsewhere(keys('second'));
    assert.deepEqual(said(), cards.map(() => 'Configured, not yet verified'));
    assert.deepEqual(['tmdbStatusIndicator', 'jellyseerrStatusIndicator'].map((id) => page.box(id).textContent), ['', ''], 'the marks beside the boxes');
});

test('another Seerr saved while the page is open: its Radarr servers are offered, and the auto-request choice has to be made again', async (t) => {
    const page = await open(t, { ...filled, AutoMovieRequestCustomSeerr: 'SEERR' });
    const note = () => page.document.querySelector('#autoMovieRequestCustomSettings .jea-note:not([hidden])')?.textContent ?? '';
    const { ajax } = page.window.ApiClient;
    page.window.ApiClient.ajax = (request) => (request.url.endsWith('/jellyseerr/radarr') ? Promise.resolve([{ id: 2, name: 'Radarr of the new Seerr', seerrMark: 'NOW' }]) : ajax(request));
    assert.deepEqual([page.box('autoMovieRequestServer').value, note()], ['2', '']);
    await page.elsewhere({ JellyseerrUrls: 'http://new-seerr:5055', JellyseerrApiKey: 'key-of-the-new' });
    const server = page.box('autoMovieRequestServer');
    assert.deepEqual([...server.options].map((option) => option.textContent), ['Select Server...', 'Radarr of the new Seerr']);
    assert.equal(server.value, '-1');
    assert.match(note(), /chosen with another API key of Seerr/);
    await saved(page);
    assert.deepEqual(page.patches, [], 'nothing is stored for the administrator');
});

test('the page takes no notice of what it saved itself', async (t) => {
    const page = await open(t);
    const sonarr = card(page, 'sonarr');
    flip(page, 'showFileSizes');
    await saved(page);
    const before = page.box('jeChangesText').textContent;
    await page.tell(['ShowFileSizes']);
    assert.equal(page.reads.count, 1);
    assert.equal(card(page, 'sonarr'), sonarr);
    assert.equal(page.box('jeChangesText').textContent, before);
    assert.equal(page.box('jeUndoBtn').hidden, false, 'it can still be undone');
});

test('somebody typing is not disturbed: the rest follows when they leave the box', async (t) => {
    const page = await open(t, { ...filled, MaintenanceModeEnabled: true });
    const box = type(page, 'maintenanceModeMessage', 'We are back at ');
    await page.elsewhere({ ShowFileSizes: !filled.ShowFileSizes, MaintenanceModeMessage: 'Theirs' });
    assert.equal(box.value, 'We are back at ');
    assert.equal(page.box('showFileSizes').checked, filled.ShowFileSizes);
    // The other window has the focus now, which is not leaving the box: its text is still theirs.
    box.dispatchEvent(new page.window.FocusEvent('focusout', { bubbles: true }));
    await page.settle();
    assert.equal(box.value, 'We are back at ');
    type(page, 'maintenanceModeMessage', 'We are back at noon');
    leaveBox(page, box);
    await page.settle();
    assert.equal(box.value, 'We are back at noon');
    assert.equal(page.box('showFileSizes').checked, !filled.ShowFileSizes);
    // What somebody else stored for the same setting is asked about, not overwritten unseen.
    const asked = [];
    page.window.JEAdmin.confirm = async (message) => { asked.push(message); return !/Changed elsewhere/.test(message); };
    await saved(page);
    await click(page, page.box('jeApplyBtn'));
    await saved(page);
    assert.match(asked.join('\n'), /Changed elsewhere/);
    assert.equal(page.server.config.MaintenanceModeMessage, 'Theirs');
    assert.equal(box.value, 'Theirs');
});

test('text begun while the settings are read is not taken away either', async (t) => {
    const page = await open(t, { ...filled, MaintenanceModeEnabled: true });
    const answers = holdReads(page);
    await page.elsewhere({ MaintenanceModeMessage: 'Theirs', ShowFileSizes: !filled.ShowFileSizes });
    await answers.waiting();
    const box = type(page, 'maintenanceModeMessage', 'Mi');
    answers.end();
    await page.settle();
    assert.equal(box.value, 'Mi');
    type(page, 'maintenanceModeMessage', filled.MaintenanceModeMessage ?? '');
    leaveBox(page, box);
    await page.settle();
    assert.equal(box.value, 'Theirs', 'nothing was changed here after all');
    assert.equal(page.box('showFileSizes').checked, !filled.ShowFileSizes);
});

test('what waits for Apply stays, and applying it stores nothing old', async (t) => {
    const page = await open(t);
    const name = card(page, 'sonarr').querySelector('.arr-instance-name');
    name.value = 'Series';
    name.dispatchEvent(new page.window.Event('change', { bubbles: true }));
    await saved(page);
    assert.equal(page.box('jeHeld').hidden, false);
    await page.elsewhere({ ShowFileSizes: !filled.ShowFileSizes, RadarrInstances: JSON.stringify([instance('Films', 'http://radarr:7878')]) });
    assert.equal(card(page, 'sonarr').querySelector('.arr-instance-name'), name, 'the card being edited is the same one');
    assert.equal(page.box('jeHeld').hidden, false);
    await click(page, page.box('jeApplyBtn'));
    await saved(page);
    assert.equal(JSON.parse(page.server.config.SonarrInstances)[0].Name, 'Series');
    assert.equal(JSON.parse(page.server.config.RadarrInstances)[0].Name, 'Films');
    assert.equal(page.server.config.ShowFileSizes, !filled.ShowFileSizes);
    assert.deepEqual(page.patches.map((patch) => Object.keys(patch.Changes)), [['SonarrInstances']]);
});

test('a switch flipped while the settings are read is saved', async (t) => {
    const page = await open(t);
    const answers = holdReads(page);
    await page.elsewhere({ ShowAudioLanguages: !filled.ShowAudioLanguages });
    await answers.waiting();
    const on = flip(page, 'showFileSizes');
    answers.end();
    await saved(page);
    assert.equal(page.server.config.ShowFileSizes, on);
    assert.equal(page.box('showFileSizes').checked, on);
    assert.equal(page.box('showAudioLanguages').checked, !filled.ShowAudioLanguages);
});

test('what others change is not offered to be applied to all users, what was changed here still is', async (t) => {
    const page = await openFresh(t);
    const { JEAdmin } = page.window;
    JEAdmin.setPerUser(['WatchProgressDefaultMode', 'ShowFileSizes', 'ShowAudioLanguages']);
    flip(page, 'showFileSizes');
    await saved(page);
    const banner = () => page.box('showFileSizes').closest('fieldset').querySelector('.jea-apply');
    assert.equal(banner().hidden, false);
    await page.elsewhere({ ShowAudioLanguages: !filled.ShowAudioLanguages });
    assert.equal(page.box('showAudioLanguages').checked, !filled.ShowAudioLanguages);
    assert.equal(banner().hidden, false);
    assert.equal(banner().querySelectorAll('li').length, 1);
});

test('the Media Tags tab reads its settings again for a change made elsewhere, once nobody types in it', async (t) => {
    let read = 0;
    const adminTags = { mountTab: async () => { read++; return { openTab() {} }; }, holdSaves: (work) => work() };
    const page = await openFresh(t, filled, { t: (key) => key, core: { tagLayout: {} }, mediaTagsSettingsUi: { registry: {} }, adminTags });
    page.document.head.append(Object.assign(page.document.createElement('link'), { id: 'jeTagAdminCss' }));
    await click(page, page.document.querySelector('.jellyfin-tab-button[data-tab="media-tags"]'));
    assert.equal(read, 1);
    await page.tell(['TagStylesEnabled']);
    assert.equal(read, 1, 'nothing is stored that the page does not know');
    await page.elsewhere({ TagStylesEnabled: !filled.TagStylesEnabled });
    assert.equal(read, 2);
    const box = page.document.createElement('input');
    page.document.querySelector('#media-tags .je-tag-admin').append(box);
    box.focus();
    await page.elsewhere({ TagStylesEnabled: filled.TagStylesEnabled });
    assert.equal(read, 2);
    box.blur();
    await page.settle();
    assert.equal(read, 3);
    // The server cannot read its settings file for a while: the tab may show what stood in for the settings.
    page.window.console.error = () => {};
    await page.elsewhere({ ClearTranslationCacheTimestamp: -1 });
    await page.elsewhere({ ClearTranslationCacheTimestamp: 0 });
    assert.equal(read, 4);
});

test('settings that could not be read are asked for again', async (t) => {
    const page = await open(t);
    const read = page.window.ApiClient.getPluginConfiguration;
    let down = true;
    page.window.ApiClient.getPluginConfiguration = async (...args) => { if (down) throw new Error('down'); return read(...args); };
    await page.elsewhere({ ShowFileSizes: !filled.ShowFileSizes });
    assert.equal(page.box('showFileSizes').checked, filled.ShowFileSizes);
    down = false;
    await new Promise((r) => setTimeout(r, 5100));
    await page.settle();
    assert.equal(page.box('showFileSizes').checked, !filled.ShowFileSizes);
});

test('a page out of sight reads them when it is shown, and one that is set aside not at all', async (t) => {
    const page = await openFresh(t);
    const first = page.document.getElementById('JellyfinEnhancedPage');
    first.classList.add('hide');
    await page.elsewhere({ ShowFileSizes: !filled.ShowFileSizes });
    assert.equal(page.reads.count, 0);
    first.classList.remove('hide');
    first.dispatchEvent(new page.window.Event('pageshow'));
    await page.settle();
    assert.equal(page.box('showFileSizes').checked, !filled.ShowFileSizes);

    const second = await openCopy(page.window);
    page.reads.count = 0;
    await page.elsewhere({ ShowFileSizes: filled.ShowFileSizes });
    assert.equal(page.reads.count, 1, 'the copy on screen reads them once');
    assert.equal(second.querySelector('#showFileSizes').checked, filled.ShowFileSizes);
});

const RECLAIMERR = { ...filled, LeavingSoonMaintainerrEnabled: false, ReclaimerrEnabled: true, ReclaimerrUrl: 'http://a.test', ReclaimerrToken: 'rcl_a' };

/** The page with one Reclaimerr stored. `sent` are the imports the server was asked for, with the address it held then. */
async function importing(t) {
    const page = await openFresh(t, RECLAIMERR);
    const { ajax } = page.window.ApiClient, sent = [], asked = [];
    page.window.ApiClient.ajax = (request) => {
        if (!/reclaimerr\/import-users/.test(request.url)) return ajax(request);
        sent.push(page.server.config.ReclaimerrUrl);
        return Promise.resolve({ created: ['Sam'], alreadyLinked: 0, needsReview: [], skipped: [] });
    };
    page.window.JEAdmin.confirm = () => new Promise((resolve) => { asked.push(resolve); });
    return { page, sent, asked, start: () => click(page, page.box('reclaimerrImportUsersBtn')), said: () => page.box('reclaimerrImportUsersLine').textContent };
}

const ANOTHER = { ReclaimerrUrl: 'http://b.test', ReclaimerrToken: 'rcl_b' };
for (const [when, store] of [
    ['and the page is told', ({ page }) => page.elsewhere(ANOTHER)],
    ['and the page has not heard of it', ({ page }) => { Object.assign(page.server.config, ANOTHER); }],
    ['with only another token', ({ page }) => page.elsewhere({ ReclaimerrToken: 'rcl_b' })],
]) test(`the user import sends nothing when another Reclaimerr is stored while it asks, ${when}`, async (t) => {
    const it = await importing(t);
    await it.start();
    assert.equal(it.asked.length, 1);
    await store(it);
    it.asked[0](true);
    await it.page.settle();
    assert.deepEqual(it.sent, []);
    assert.match(it.said(), /^Changed elsewhere since this page read it: .*Reclaimerr.*\. Import was not attempted\.$/);
    assert.equal(it.page.box('reclaimerrImportUsersBtn').disabled, false);
    // Asked again it goes to the one that is stored, which the page shows by then.
    const now = it.page.server.config.ReclaimerrUrl;
    assert.equal(it.page.box('ReclaimerrUrl').value, now);
    await it.start();
    it.asked[1](true);
    await it.page.settle();
    assert.deepEqual(it.sent, [now]);
});

test('the user import does not go to the stored Reclaimerr while another one waits for Apply', async (t) => {
    const it = await importing(t);
    typeInto(it.page, 'ReclaimerrUrl', 'http://b.test');
    await it.start();
    assert.deepEqual([it.asked.length, it.sent], [0, []], 'at once, before the page has saved');
    assert.equal(it.said(), 'Apply or discard the waiting changes first. Import was not attempted.');
    assert.equal(it.page.box('reclaimerrImportUsersBtn').disabled, false);
});
