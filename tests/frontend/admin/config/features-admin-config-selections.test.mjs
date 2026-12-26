// Choices the configuration page must not widen, drop or overwrite when it saves: empty and not yet loaded selections.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shareConfigPage, change, serverLists } from '../../helpers/config-page.mjs';
import { filled } from '../../helpers/config-page-filled.mjs';

const openPage = shareConfigPage();

// A map written as "source:scale,..." in whatever order the rows are in.
const comparable = (key, value) => (key === 'MdblistRatingsSourceScales' ? String(value).split(',').sort().join(',') : JSON.stringify(value));

/** Names of the settings whose value differs. */
const differing = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((key) => comparable(key, a[key]) !== comparable(key, b[key])).sort();

test('a saved auto-request choice survives while the quality mode does not use it', async (t) => {
    const stored = { ...filled, AutoMovieRequestQualityMode: 'default' };
    const saved = await (await openPage(t, stored)).save();
    assert.deepEqual(differing(stored, saved), []);
});

// "Nothing ticked" is stored the same way as "everything", so these are not saved.
async function refusedSave(t, stored, choose, options) {
    const page = await openPage(t, stored, options);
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
    const page = await openPage(t, { ...filled, MaintenanceModeAffectedUsers: '[]' });
    assert.equal(page.document.querySelector('#mmUsers_all').checked, true);
    await page.save();
    assert.equal(page.puts.length, 0, 'showing it that way changes nothing');
});

test('MDBList with no rating source ticked is not saved as every source', async (t) => {
    const stored = { ...filled, MdblistRatingsEnabled: true };
    const said = await refusedSave(t, stored, untickAll('#mdblistRatingsSourcesAdmin .je-mdblist-source-toggle'));
    assert.match(said, /No MDBList rating sources are ticked/);
});

test('with MDBList off, unticking every source keeps the stored ones', async (t) => {
    const page = await openPage(t, { ...filled, MdblistRatingsEnabled: false });
    untickAll('#mdblistRatingsSourcesAdmin .je-mdblist-source-toggle')(page.document);
    assert.equal((await page.save()).MdblistRatingsSources, 'imdb,tmdb');
});

test('the saved language is listed once, under its name', async (t) => {
    const { document } = await openPage(t, filled);
    const select = document.getElementById('DefaultLanguage');
    const options = [...select.options].filter((o) => o.value === 'de');
    assert.deepEqual([select.value, options.map((o) => o.textContent)], ['de', ['German']]);
});

const settle = async (window) => { for (let i = 0; i < 40; i++) await new Promise((r) => window.setTimeout(r, 0)); };
test('users are not imported when the save before the import was refused', async (t) => {
    const page = await openPage(t, filled);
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
    const page = await openPage(t, filled, { respond: slow });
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
    const page = await openPage(t, filled, { respond: two });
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

for (const late of ['answer', 'failure']) {
    test(`a late ${late} for a server no longer picked leaves the picked server's profiles and folders`, async (t) => {
        const waiting = {};
        const slow = (url) => {
            const id = /\/jellyseerr\/radarr\/(\d)$/.exec(url)?.[1];
            if (id && Number(id) > 2) return new Promise((resolve, reject) => { waiting[id] = { resolve, reject }; });
            return url.endsWith('/jellyseerr/radarr') ? Promise.resolve([{ id: 2, name: 'A' }, { id: 3, name: 'B' }, { id: 4, name: 'C' }]) : undefined;
        };
        const page = await openPage(t, filled, { respond: slow });
        const { window, document } = page;
        const server = document.getElementById('autoMovieRequestServer');
        const details = (id) => ({ profiles: [{ id: id * 10, name: `P${id}` }], rootFolders: [{ path: `/${id}` }] });
        change(window, server, '3');
        change(window, server, '4');
        waiting[4].resolve(details(4));
        await settle(window);
        if (late === 'answer') waiting[3].resolve(details(3)); else waiting[3].reject(new Error('timeout'));
        await settle(window);
        const offered = (id) => [...document.getElementById(id).options].map((each) => each.value);
        assert.deepEqual(offered('autoMovieRequestProfile'), ['0', '40']);
        assert.deepEqual(offered('autoMovieRequestRootFolder'), ['', '/4']);
        // No server at all: the answer for the last one picked is not shown either.
        change(window, server, '3');
        change(window, server, '-1');
        if (late === 'answer') waiting[3].resolve(details(3)); else waiting[3].reject(new Error('timeout'));
        await settle(window);
        assert.equal(document.getElementById('autoMovieRequestProfile').options[0].textContent, 'Select a server first...');
    });
}

test('of two reads of the server list only the latest is shown', async (t) => {
    const waiting = [];
    let hold = false;
    const page = await openPage(t, filled, { respond: (url) => (hold && url.endsWith('/jellyseerr/radarr') ? new Promise((resolve, reject) => waiting.push({ resolve, reject })) : undefined) });
    const { window, document } = page;
    hold = true;
    const mode = document.getElementById('autoMovieRequestQualityMode');
    for (const value of ['default', 'custom', 'default', 'custom']) change(window, mode, value);
    assert.equal(waiting.length, 2);
    waiting[1].resolve([{ id: 2, name: 'Radarr' }]);
    await settle(window);
    waiting[0].reject(new Error('timeout'));
    await settle(window);
    const server = document.getElementById('autoMovieRequestServer');
    assert.equal(server.value, '2');
    assert.equal(server.selectedOptions[0].textContent, 'Radarr');
});

test('switching between All users and Selected users keeps the ticks', async (t) => {
    const users = [{ Id: serverLists.userId, Username: 'Pat' }, { Id: 'b'.repeat(32), Username: 'Sam' }];
    let reads = 0;
    const page = await openPage(t, filled, { respond: (url) => { if (!url.endsWith('/MaintenanceMode/Users')) return undefined; reads++; return Promise.resolve(users); } });
    const { window, document } = page;
    const opened = reads;
    const pick = (id) => { const radio = document.getElementById(id); radio.checked = true; radio.dispatchEvent(new window.Event('change', { bubbles: true })); };
    const ticks = () => [...document.querySelectorAll('.je-mm-user-cb')].map((box) => box.checked);
    assert.deepEqual(ticks(), [true, false]);
    for (const box of document.querySelectorAll('.je-mm-user-cb')) box.click();
    assert.deepEqual(ticks(), [false, true]);
    pick('mmUsers_all');
    pick('mmUsers_select');
    await settle(window);
    assert.deepEqual(ticks(), [false, true]);
    document.querySelectorAll('.je-mm-user-cb')[1].click();
    pick('mmUsers_all');
    pick('mmUsers_select');
    await settle(window);
    assert.deepEqual(ticks(), [false, false], 'nothing ticked is not everyone');
    assert.equal(reads, opened, 'the list is not read again');
});

test('choosing Selected users asks for the list again when it did not load', async (t) => {
    let fail = true;
    const page = await openPage(t, { ...filled, MaintenanceModeAffectedUsers: 'all' }, { respond: (url) => (url.endsWith('/MaintenanceMode/Users') && fail ? Promise.reject(new Error('down')) : undefined) });
    fail = false;
    const radio = page.document.getElementById('mmUsers_select');
    radio.checked = true;
    radio.dispatchEvent(new page.window.Event('change', { bubbles: true }));
    await settle(page.window);
    assert.equal(page.document.querySelectorAll('.je-mm-user-cb').length, 1);
});

test('a Spoiler Guard selection of deleted libraries is not turned into every library', async (t) => {
    const stored = { ...filled, SpoilerAutoEnableLibraryIds: '99999999999999999999999999999999' };
    const page = await openPage(t, stored);
    assert.equal((await page.save()).SpoilerAutoEnableLibraryIds, stored.SpoilerAutoEnableLibraryIds);
    page.document.querySelector('input.spoilerAutoEnableLibrary').click();
    assert.equal((await page.save()).SpoilerAutoEnableLibraryIds, serverLists.libraryId);
});
