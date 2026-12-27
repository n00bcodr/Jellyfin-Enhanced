// Settings stored elsewhere while the settings page is open: in another tab, by another administrator, by the server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HARNESS_CACHE_KEY } from '../../helpers/admin-config-page.mjs';
import { bootConfigPage } from '../../helpers/config-page.mjs';
import { filled, instance } from '../../helpers/config-page-filled.mjs';
import { click, flip, holdReads, saved, typeInto } from '../../helpers/config-page-autosave.mjs';
import { openCopy } from '../../helpers/config-page-copies.mjs';
import { liveFixture } from '../../helpers/live.mjs';

/** The page with a loader that tells it of changes; `elsewhere(changes)` stores them as somebody else and has it told. */
async function open(t, stored = filled, client = {}) {
    const { live, change } = liveFixture();
    const page = await bootConfigPage(t, stored, { globals: { jeAdminTagsKey: HARNESS_CACHE_KEY, JellyfinEnhanced: { live, ...client } } });
    const reads = { count: 0 };
    const read = page.window.ApiClient.getPluginConfiguration;
    page.window.ApiClient.getPluginConfiguration = (...args) => { reads.count++; return read(...args); };
    const tell = async (names) => { change({ config: names }); await page.settle(); };
    const elsewhere = async (changes) => { Object.assign(page.server.config, changes); await tell(Object.keys(changes)); };
    return Object.assign(page, { change, tell, elsewhere, reads, box: (id) => page.document.getElementById(id) });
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
    const page = await open(t);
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
    const page = await open(t, filled, { t: (key) => key, core: { tagLayout: {} }, mediaTagsSettingsUi: { registry: {} }, adminTags });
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
    const page = await open(t);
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
