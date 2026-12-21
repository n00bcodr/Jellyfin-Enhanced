// Safety net for the configuration page: nothing it loads may be lost or rewritten by saving, and every setting it can
// edit stays editable. The starting configuration is the dump of PluginConfiguration's defaults.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { bootConfigPage, clone, serverLists } from '../../helpers/config-page.mjs';

const fixture = (name) => new URL(`../../fixtures/${name}`, import.meta.url);
const defaults = JSON.parse(readFileSync(fixture('plugin-configuration.json'), 'utf8'));
const editedFile = fixture('config-page-edited-settings.json');

// Choices for the parts of the page that are lists and cards rather than single controls.
// No PathMappings: the instances' path mappings come with upstream 05e8b337 (Search and Manage in the item menu), which this
// tree has not ported yet, so the page has no control for them.
const instance = (name, url) => ({ Name: name, Url: url, ApiKey: `key-${name}`, UrlMappings: 'http://a|http://b', Enabled: true });
const filled = {
    ...clone(defaults),
    SonarrInstances: JSON.stringify([instance('Shows', 'http://sonarr:8989'), instance('Anime', 'http://anime:8989')]),
    RadarrInstances: JSON.stringify([instance('Movies', 'http://radarr:7878')]),
    // The single-instance fields mirror the first instance.
    SonarrUrl: 'http://sonarr:8989', SonarrApiKey: 'key-Shows', SonarrUrlMappings: 'http://a|http://b',
    RadarrUrl: 'http://radarr:7878', RadarrApiKey: 'key-Movies', RadarrUrlMappings: 'http://a|http://b',
    Shortcuts: defaults.Shortcuts.map((shortcut, i) => (i === 0 ? { ...shortcut, Key: 'Shift+Z' } : shortcut)),
    DefaultLanguage: 'de',
    DEFAULT_REGION: 'IE',
    AutoMovieRequestQualityMode: 'custom',
    AutoMovieRequestCustomServerId: 2,
    AutoMovieRequestCustomProfileId: 7,
    AutoMovieRequestCustomRootFolder: '/movies',
    JellyseerrImportBlockedUsers: serverLists.userId,
    SpoilerAutoEnableLibraryIds: serverLists.libraryId,
    SpoilerStripSeriesOverview: false,
    MaintenanceModeAffectedUsers: JSON.stringify([serverLists.userId]),
    ShowArrLinksAsText: true,
    ShowLetterboxdLinkAsText: true,
    MdblistRatingsSources: 'imdb,tmdb',
};

/**
 * Set every control on the page to another valid value. A setting shown twice (a card and its --mirror copy) is changed on
 * the original only, with the events the page uses to keep the two in step. Other controls get no events: Save reads
 * them as they are, and firing them for hundreds of controls is slow.
 */
function changeEverything({ window, document }) {
    const page = document.getElementById('JellyfinEnhancedPage');
    // Two lists read "nothing ticked" as "everything", so only the last rating source changes and the maintenance users
    // stay as they are.
    const sources = [...page.querySelectorAll('#mdblistRatingsSourcesAdmin .je-mdblist-source-toggle')];
    const keep = new Set([...sources.slice(0, -1), ...page.querySelectorAll('.je-mm-user-cb')]);
    for (const el of page.querySelectorAll('input, select, textarea')) {
        if (['button', 'submit', 'file', 'search', 'radio'].includes(el.type) || keep.has(el)) continue;
        if (el.closest('[id$="--mirror"], .arr-instance-card, #media-tags')) continue;
        if (el.type === 'checkbox') el.checked = !el.checked;
        else if (el.tagName === 'SELECT') {
            const other = [...el.options].find((o) => o.value !== el.value && !o.disabled);
            if (!other) continue;
            el.value = other.value;
        } else if (el.type === 'number' || el.type === 'range') {
            const next = (Number(el.value) || 0) + 1;
            el.value = String(el.max !== '' && next > Number(el.max) ? next - 2 : next);
        } else if (el.type === 'color') el.value = '#123456';
        else if (el.type === 'time') el.value = '03:15';
        else el.value = `http://changed.example/${el.id || el.name}`;
        if (el.id && document.getElementById(`${el.id}--mirror`)) {
            el.dispatchEvent(new window.Event('input', { bubbles: true }));
            el.dispatchEvent(new window.Event('change', { bubbles: true }));
        }
    }
}

// A map written as "source:scale,..." in whatever order the rows are in.
const comparable = (key, value) => (key === 'MdblistRatingsSourceScales' ? String(value).split(',').sort().join(',') : JSON.stringify(value));

/** Names of the settings whose value differs. */
const differing = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((key) => comparable(key, a[key]) !== comparable(key, b[key])).sort();

test('saving an untouched page changes nothing', async (t) => {
    const saved = await (await bootConfigPage(t, filled)).save();
    assert.deepEqual(differing(filled, saved), []);
});

// The controls behind these settings are built from lists the page fetches.
for (const lists of ['empty', 'fail', 'hang']) {
    test(`saving while the lists ${{ empty: 'come back empty', fail: 'fail to load', hang: 'are still loading' }[lists]} changes nothing`, async (t) => {
        const saved = await (await bootConfigPage(t, filled, { lists })).save();
        assert.deepEqual(differing(filled, saved), []);
    });
}

test('a saved auto-request choice survives while the quality mode does not use it', async (t) => {
    const stored = { ...filled, AutoMovieRequestQualityMode: 'default' };
    const saved = await (await bootConfigPage(t, stored)).save();
    assert.deepEqual(differing(stored, saved), []);
});

// "Nothing ticked" is stored the same way as "everything", so these are not saved.
async function refusedSave(t, stored, choose, options) {
    const page = await bootConfigPage(t, stored, options);
    choose(page.document);
    page.document.getElementById('JellyfinEnhancedForm').dispatchEvent(new page.window.Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 40; i++) await new Promise((r) => page.window.setTimeout(r, 0));
    assert.equal(page.puts.length, 0, 'nothing was saved');
    return page.document.body.textContent;
}
const untickAll = (selector) => (document) => document.querySelectorAll(selector).forEach((box) => { box.checked = false; });

test('maintenance mode with no user ticked is not saved as every user', async (t) => {
    const said = await refusedSave(t, filled, untickAll('.je-mm-user-cb'));
    assert.match(said, /No users are ticked for Maintenance Mode/);
});

test('choosing selected users before their list has loaded is not saved as every user', async (t) => {
    const stored = { ...filled, MaintenanceModeAffectedUsers: 'all' };
    const said = await refusedSave(t, stored, (document) => { document.querySelector('#mmUsers_select').checked = true; }, { lists: 'fail' });
    assert.match(said, /there are none to tick/);
});

test('an empty stored user selection shows as All users, which is what the server does with it', async (t) => {
    const page = await bootConfigPage(t, { ...filled, MaintenanceModeAffectedUsers: '[]' });
    assert.equal(page.document.querySelector('#mmUsers_all').checked, true);
    assert.equal((await page.save()).MaintenanceModeAffectedUsers, 'all');
});

test('MDBList with no rating source ticked is not saved as every source', async (t) => {
    const stored = { ...filled, MdblistRatingsEnabled: true };
    const said = await refusedSave(t, stored, untickAll('#mdblistRatingsSourcesAdmin .je-mdblist-source-toggle'));
    assert.match(said, /No MDBList rating sources are ticked/);
});

test('with MDBList off, unticking every source keeps the stored ones', async (t) => {
    const page = await bootConfigPage(t, { ...filled, MdblistRatingsEnabled: false });
    untickAll('#mdblistRatingsSourcesAdmin .je-mdblist-source-toggle')(page.document);
    assert.equal((await page.save()).MdblistRatingsSources, 'imdb,tmdb');
});

test('the saved language is listed once, under its name', async (t) => {
    const { document } = await bootConfigPage(t, filled);
    const select = document.getElementById('DefaultLanguage');
    const options = [...select.options].filter((o) => o.value === 'de');
    assert.deepEqual([select.value, options.map((o) => o.textContent)], ['de', ['German']]);
});

const settle = async (window) => { for (let i = 0; i < 40; i++) await new Promise((r) => window.setTimeout(r, 0)); };
const change = (window, el, value) => { el.value = value; el.dispatchEvent(new window.Event('change', { bubbles: true })); };

test('users are not imported when the save before the import was refused', async (t) => {
    const page = await bootConfigPage(t, filled);
    const posted = [];
    const ajax = page.window.ApiClient.ajax;
    page.window.ApiClient.ajax = (o) => { if (o.type === 'POST') posted.push(o.url); return ajax(o); };
    untickAll('.je-mm-user-cb')(page.document);
    const button = page.document.getElementById('btnImportJellyseerrUsers');
    button.disabled = false; // greyed out until Seerr is set up
    button.click();
    await settle(page.window);
    assert.deepEqual(posted.filter((url) => url.includes('import')), []);
    assert.match(page.document.getElementById('importUsersResult').textContent, /Import was not attempted/);
});

test('a late failure for a server no longer picked does not erase the saved choice', async (t) => {
    let fail;
    const slow = (url) => (url.endsWith('/jellyseerr/radarr/3') ? new Promise((_, reject) => { fail = reject; })
        : url.endsWith('/jellyseerr/radarr') ? Promise.resolve([{ id: 2, name: 'A' }, { id: 3, name: 'B' }]) : undefined);
    const page = await bootConfigPage(t, filled, { respond: slow });
    const server = page.document.getElementById('autoMovieRequestServer');
    change(page.window, server, '3');
    change(page.window, server, '2');
    await settle(page.window);
    fail(new Error('timeout'));
    await settle(page.window);
    const saved = await page.save();
    assert.deepEqual([saved.AutoMovieRequestCustomServerId, saved.AutoMovieRequestCustomProfileId, saved.AutoMovieRequestCustomRootFolder], [2, 7, '/movies']);
});

test('a newly saved auto-request choice is what the lists select again', async (t) => {
    const two = (url) => (url.endsWith('/jellyseerr/radarr') ? Promise.resolve([{ id: 2, name: 'A' }, { id: 3, name: 'B' }])
        : url.endsWith('/jellyseerr/radarr/3') ? Promise.resolve({ profiles: [{ id: 9, name: 'UHD' }], rootFolders: [{ path: '/uhd' }] }) : undefined);
    const page = await bootConfigPage(t, filled, { respond: two });
    const { window, document } = page;
    change(window, document.getElementById('autoMovieRequestServer'), '3');
    await settle(window);
    document.getElementById('autoMovieRequestProfile').value = '9';
    document.getElementById('autoMovieRequestRootFolder').value = '/uhd';
    await page.save();
    const mode = document.getElementById('autoMovieRequestQualityMode');
    change(window, mode, 'default');
    change(window, mode, 'custom');
    await settle(window);
    const saved = await page.save();
    assert.deepEqual([saved.AutoMovieRequestCustomServerId, saved.AutoMovieRequestCustomProfileId, saved.AutoMovieRequestCustomRootFolder], [3, 9, '/uhd']);
});

test('a Spoiler Guard selection of deleted libraries is not turned into every library', async (t) => {
    const stored = { ...filled, SpoilerAutoEnableLibraryIds: '99999999999999999999999999999999' };
    const page = await bootConfigPage(t, stored);
    assert.equal((await page.save()).SpoilerAutoEnableLibraryIds, stored.SpoilerAutoEnableLibraryIds);
    page.document.querySelector('input.spoilerAutoEnableLibrary').click();
    assert.equal((await page.save()).SpoilerAutoEnableLibraryIds, serverLists.libraryId);
});

test('what was chosen on the page is loaded back and saved again unchanged', async (t) => {
    const page = await bootConfigPage(t, filled);
    const untouched = await page.save();
    changeEverything(page);
    const chosen = await page.save();
    const reloaded = await (await bootConfigPage(t, chosen)).save();
    assert.deepEqual(differing(chosen, reloaded), [], 'a setting that is saved but not loaded back');

    // A setting the page stops saving would pass the check above, so the editable ones are listed.
    const edited = differing(untouched, chosen);
    if (process.env.JE_UPDATE_FIXTURES === '1') writeFileSync(editedFile, `${JSON.stringify(edited, null, 2)}\n`);
    assert.deepEqual(edited, JSON.parse(readFileSync(editedFile, 'utf8')),
        'the settings the page can edit changed; if intended, run this file with JE_UPDATE_FIXTURES=1');
});
