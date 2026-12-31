// je-test: with admin-cfg-4
// Choices the configuration page must not widen, drop or overwrite when it saves: empty and not yet loaded selections.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shareConfigPage, change, serverLists } from '../../helpers/config-page.mjs';
import { filled } from '../../helpers/config-page-filled.mjs';
import { click, flip, rows, saved } from '../../helpers/config-page-autosave.mjs';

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

for (const [what, stored] of [['cut short', `["${serverLists.userId}"`], ['a name typed into the file', 'alice'], ['a list of something else', '[{}]']]) {
    test(`a stored user selection that cannot be read is not maintenance for everybody: ${what}`, async (t) => {
        const page = await openPage(t, { ...filled, MaintenanceModeEnabled: false, MaintenanceModeAffectedUsers: stored });
        const { document } = page;
        const started = [];
        const { ajax } = page.window.ApiClient;
        page.window.ApiClient.ajax = (o) => { if (/MaintenanceMode\/Enable/.test(o.url)) started.push(JSON.parse(o.data).affectedUserIds); return ajax(o); };
        assert.deepEqual([document.querySelector('#mmUsers_select').checked, document.querySelectorAll('.je-mm-user-cb').length, document.querySelectorAll('.je-mm-user-cb:checked').length], [true, 1, 0]);
        flip(page, 'maintenanceModeEnabled');
        await saved(page);
        await click(page, document.getElementById('jeApplyBtn'));
        assert.deepEqual([started, page.server.config.MaintenanceModeEnabled], [[], false], 'nobody is locked out');
        assert.match(document.body.textContent, /No users are ticked for Maintenance Mode/);
        document.querySelector('.je-mm-user-cb').click();
        await click(page, document.getElementById('jeApplyBtn'));
        assert.deepEqual(started, [[serverLists.userId]], 'only who was ticked is locked out');
    });
}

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

// A server, a profile and a folder are only numbers and names, and every Seerr has the same ones. The list of servers says
// which Seerr it is of, and that is stored with what is chosen from it.
const autoMovieChoice = ({ config }) => ['ServerId', 'ProfileId', 'RootFolder', 'Seerr'].map((part) => config[`AutoMovieRequestCustom${part}`]);
const nothingChosen = { AutoMovieRequestCustomServerId: -1, AutoMovieRequestCustomProfileId: 0, AutoMovieRequestCustomRootFolder: '' };
const picked = ({ document }) => ['Server', 'Profile', 'RootFolder'].map((part) => document.getElementById(`autoMovieRequest${part}`).selectedOptions[0].textContent);
const chooseAgain = ({ document }) => /chosen with another API key of Seerr/.test([...document.querySelectorAll('#autoMovieRequestCustomSettings .jea-note:not([hidden])')].map((note) => note.textContent).join());
const pick = async (page, list, value) => { change(page.window, page.document.getElementById(`autoMovieRequest${list}`), value); await saved(page); };
const pickServer = (page, id) => pick(page, 'Server', id);
/** Seerr's servers, with the mark there is when they are asked for. */
const seerr = (mark) => {
    const at = { mark };
    return Object.assign(at, { respond: (url) => (url.endsWith('/jellyseerr/radarr') ? Promise.resolve([{ id: 2, name: 'Radarr', seerrMark: at.mark }, { id: 3, name: 'Radarr 4K', seerrMark: at.mark }]) : undefined) });
};

test('an auto-request choice made in another Seerr has to be made again, and until then stays stored', async (t) => {
    const page = await openPage(t, { ...filled, AutoMovieRequestCustomSeerr: 'FORMER' }, seerr('NOW'));
    const { window, document, server } = page;
    assert.deepEqual(picked(page), ['Select Server...', 'Select a server first...', 'Select a server first...']);
    assert.equal(chooseAgain(page), true);
    flip(page, 'showFileSizes');
    await saved(page);
    assert.deepEqual(autoMovieChoice(server), [2, 7, '/movies', 'FORMER']);
    // The same number is another server now, so nothing of the former one stays with it.
    await pickServer(page, '2');
    assert.equal(chooseAgain(page), false);
    assert.deepEqual(autoMovieChoice(server), [2, 0, '', 'NOW']);
    change(window, document.getElementById('autoMovieRequestProfile'), '7');
    await saved(page);
    assert.deepEqual(autoMovieChoice(server), [2, 7, '', 'NOW']);
    assert.equal(chooseAgain(page), false);
    // Undo brings the former choice back as what it was.
    for (let i = 0; i < 2; i++) await click(page, document.getElementById('jeUndoBtn'));
    assert.deepEqual(autoMovieChoice(server), [2, 7, '/movies', 'FORMER']);
    assert.equal(chooseAgain(page), true);
});

// Nothing tells these pages what is stored: they only have what they read before.
const applyKey = async (page, of, key) => { of.mark = `OF ${key}`; change(page.window, page.document.getElementById('JellyseerrApiKey'), key); await page.save(); };

test('an auto-request choice made right after a Seerr was applied is one of that Seerr', async (t) => {
    const of = seerr('');
    const page = await openPage(t, { ...filled, ...nothingChosen, AutoMovieRequestQualityMode: 'default', JellyseerrApiKey: '', AutoMovieRequestCustomSeerr: 'LONG AGO' }, of);
    await applyKey(page, of, 'FIRST');
    change(page.window, page.document.getElementById('autoMovieRequestQualityMode'), 'custom');
    await saved(page);
    assert.equal(chooseAgain(page), false, 'nothing was chosen yet');
    await pickServer(page, '2');
    assert.deepEqual(autoMovieChoice(page.server), [2, 0, '', 'OF FIRST']);
    await applyKey(page, of, 'SECOND');
    assert.deepEqual([picked(page)[0], chooseAgain(page)], ['Select Server...', true]);
    await pickServer(page, '2');
    assert.deepEqual(autoMovieChoice(page.server), [2, 0, '', 'OF SECOND']);
});

test('an auto-request choice cleared in one Seerr and undone in another has to be made again', async (t) => {
    const of = seerr('OF FIRST');
    const page = await openPage(t, { ...filled, AutoMovieRequestCustomSeerr: 'OF FIRST' }, of);
    await pickServer(page, '-1');
    await applyKey(page, of, 'SECOND');
    assert.equal(chooseAgain(page), false, 'there is no choice');
    await click(page, page.document.getElementById('jeUndoBtn'));
    await saved(page);
    assert.deepEqual([autoMovieChoice(page.server), picked(page)[0], chooseAgain(page)], [[2, 7, '/movies', 'OF FIRST'], 'Select Server...', true]);
});

for (const [then, made] of [
    ['picked', (page) => pickServer(page, '3')],
    ['undone', (page) => click(page, page.document.getElementById('jeUndoBtn'))],
]) {
    test(`an auto-request server ${then} before the page heard of another Seerr is not stored as one of that Seerr`, async (t) => {
        const page = await openPage(t, { ...filled, AutoMovieRequestCustomSeerr: 'FORMER' }, seerr('FORMER'));
        if (then === 'undone') await pickServer(page, '3');
        const shown = autoMovieChoice(page.server);
        // In a second tab another one was set, and the same numbers were chosen there.
        page.server.config.AutoMovieRequestCustomSeerr = 'NOW';
        const asked = [];
        page.window.JEAdmin.confirm = async (text) => { asked.push(text); return false; };
        await made(page);
        assert.deepEqual([asked.length, autoMovieChoice(page.server)], [1, [...shown.slice(0, 3), 'NOW']]);
        assert.match(asked[0], /Changed elsewhere since this page read it:\s+.*Radarr Server/);
        page.window.JEAdmin.confirm = async () => true;
        await made(page);
        assert.deepEqual(autoMovieChoice(page.server), then === 'undone' ? [2, 7, '/movies', 'FORMER'] : [3, 0, '', 'FORMER']);
    });
}

for (const [before, stored, id] of [
    ['was made in another Seerr', {}, '2'],
    ['was cleared in another Seerr', nothingChosen, '3'],
]) {
    test(`an auto-request server that could not be saved at once is saved as one of the Seerr it was picked in; the choice before it ${before}`, async (t) => {
        const page = await openPage(t, { ...filled, ...stored, AutoMovieRequestCustomSeerr: 'FORMER' }, seerr('NOW'));
        const { window, document } = page, { ajax } = window.ApiClient;
        window.ApiClient.ajax = async (request) => { if (request.type === 'POST') throw { status: 503 }; return ajax(request); };
        change(window, document.getElementById('TMDB_API_KEY'), 'typed by mistake');
        await pickServer(page, id);
        assert.match(document.getElementById('jeChangesText').textContent, /Not saved: the server could not be reached/);
        window.ApiClient.ajax = ajax;
        // Discard gives up the key that waits for Apply. It reads the settings again and keeps the server that is not saved yet.
        await click(page, document.getElementById('jeDiscardBtn'));
        await saved(page);
        assert.deepEqual(autoMovieChoice(page.server), [Number(id), 0, '', 'NOW']);
        assert.equal(chooseAgain(page), false);
    });
}

for (const [what, stored, picks] of [
    ['a server goes together with the profile and folder chosen from it', nothingChosen, [['Server', '2'], ['Profile', '7'], ['RootFolder', '/movies']]],
    ['a profile does not come back to another server', {}, [['Profile', '0'], ['Server', '3']]],
]) {
    test(`undoing an earlier part of an auto-request choice: ${what}`, async (t) => {
        const page = await openPage(t, { ...filled, ...stored, AutoMovieRequestCustomSeerr: 'SEERR' }, seerr('SEERR'));
        const before = autoMovieChoice(page.server), shownBefore = picked(page);
        for (const [list, value] of picks) await pick(page, list, value);
        await click(page, page.document.getElementById('jeChangesToggle'));
        const buttons = rows(page.document).map((row) => [...row.querySelectorAll('button')]);
        const undoes = (each) => each.map((button) => button.textContent);
        assert.deepEqual(undoes(buttons.at(-1)), ['Undo this and everything above']);
        if (picks.length > 2) assert.deepEqual(undoes(buttons[1]), ['Undo', 'Undo this and everything above'], 'a profile is no part of the folder chosen after it');
        await click(page, buttons.at(-1)[0]);
        await saved(page);
        assert.deepEqual(autoMovieChoice(page.server), before);
        assert.deepEqual(picked(page), shownBefore);
    });
}

test('undoing an auto-request server asks first when its profile and folder were picked in another tab', async (t) => {
    const page = await openPage(t, { ...filled, ...nothingChosen, AutoMovieRequestCustomSeerr: 'SEERR' }, seerr('SEERR'));
    await pickServer(page, '2');
    Object.assign(page.server.config, { AutoMovieRequestCustomProfileId: 7, AutoMovieRequestCustomRootFolder: '/movies' });
    const asked = [];
    let overwrite = false;
    page.window.JEAdmin.confirm = async (text) => { asked.push(text); return overwrite; };
    const undo = async () => { await click(page, page.document.getElementById('jeUndoBtn')); await saved(page); };
    await undo();
    assert.deepEqual(autoMovieChoice(page.server), [2, 7, '/movies', 'SEERR']);
    assert.match(asked.join(), /Changed elsewhere since this page read it:\s+.*Quality Profile\s+.*Root Folder/);
    overwrite = true;
    await undo();
    assert.deepEqual(autoMovieChoice(page.server), [-1, 0, '', 'SEERR']);
});

test('an auto-request server saved beside a setting that the server refuses is undone without a question', async (t) => {
    const page = await openPage(t, { ...filled, ...nothingChosen, AutoMovieRequestCustomSeerr: 'FORMER' }, seerr('NOW'));
    const { window, document } = page, { ajax } = window.ApiClient, asked = [];
    window.JEAdmin.confirm = async (text) => { asked.push(text); return false; };
    window.ApiClient.ajax = async (request) => {
        if (request.type === 'POST' && 'ShowFileSizes' in (JSON.parse(request.data).Changes ?? {})) throw { status: 400, json: async () => ({ error: 'not now' }) };
        return ajax(request);
    };
    flip(page, 'showFileSizes');
    await saved(page);
    await pickServer(page, '2');
    assert.deepEqual(autoMovieChoice(page.server), [2, 0, '', 'NOW']);
    await click(page, document.getElementById('jeChangesToggle'));
    assert.equal(rows(document)[0].querySelector('.je-changes-what').title, 'Radarr Server');
    await click(page, document.getElementById('jeUndoBtn'));
    await saved(page);
    assert.deepEqual([asked, autoMovieChoice(page.server)], [[], [-1, 0, '', 'FORMER']]);
});

test('an auto-request server is not undone alone when the profile picked after it is only saved by that press, and the reason is true', async (t) => {
    const page = await openPage(t, { ...filled, ...nothingChosen, AutoMovieRequestCustomSeerr: 'SEERR' }, seerr('SEERR'));
    const { window, document } = page, { ajax } = window.ApiClient, told = [];
    window.JEAdmin.alert = async ({ message }) => { told.push(message); };
    await pickServer(page, '2');
    await click(page, document.getElementById('jeChangesToggle'));
    window.ApiClient.ajax = async (request) => { if (request.type === 'POST') throw { status: 503 }; return ajax(request); };
    await pick(page, 'Profile', '7');
    window.ApiClient.ajax = ajax;
    await click(page, [...rows(document).at(-1).querySelectorAll('button')].find((button) => button.textContent === 'Undo'));
    await saved(page);
    assert.deepEqual(autoMovieChoice(page.server), [2, 7, '', 'SEERR']);
    assert.match(told.join(), /touched the same setting, or one that belongs to it/);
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
    const stored = { ...filled, SpoilerBlurEnabled: true, SpoilerAutoEnableLibraryIds: '99999999999999999999999999999999' };
    const page = await openPage(t, stored);
    assert.equal((await page.save()).SpoilerAutoEnableLibraryIds, stored.SpoilerAutoEnableLibraryIds);
    page.document.querySelector('input.spoilerAutoEnableLibrary').click();
    assert.equal((await page.save()).SpoilerAutoEnableLibraryIds, serverLists.libraryId);
});
