// je-test: with admin-cfg-3
// Undo and the history panel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shareConfigPage } from '../../helpers/config-page.mjs';
import { filled } from '../../helpers/config-page-filled.mjs';
import { flip, typeInto, saved, click, rows, until } from '../../helpers/config-page-autosave.mjs';

const openPage = shareConfigPage();
// A heart, a family and the flag of England: each is one sign of several characters.
const EMOJI = ['\u2764\ufe0f', '\u{1f468}\u200d\u{1f469}\u200d\u{1f467}', '\u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}'];

const rowButtons = (row) => [...row.querySelectorAll('button')].map((b) => b.textContent);
const button = (row, text) => [...row.querySelectorAll('button')].find((b) => b.textContent === text);

test('Undo reverses the latest change, one at a time, back to where the visit started', async (t) => {
    const page = await openPage(t, filled);
    flip(page, 'showFileSizes');
    await saved(page);
    flip(page, 'showAudioLanguages');
    await saved(page);
    const undo = page.document.getElementById('jeUndoBtn');
    await click(page, undo);
    assert.equal(page.server.config.ShowAudioLanguages, filled.ShowAudioLanguages);
    assert.notEqual(page.server.config.ShowFileSizes, filled.ShowFileSizes);
    assert.equal(page.document.getElementById('showAudioLanguages').checked, filled.ShowAudioLanguages, 'the control follows');
    await click(page, undo);
    assert.equal(page.server.config.ShowFileSizes, filled.ShowFileSizes);
    assert.equal(page.document.getElementById('jeChangesBar').hidden, true, 'nothing left to undo');
});

test('no arrow on the page is drawn with Jellyfin\'s fonts, through all of which the browser would look for it, and no text that stays is told twice', async (t) => {
    const page = await openPage(t, filled);
    const { window, document } = page, card = document.getElementById('jeChangesText'), waiting = document.getElementById('jeHeldText');
    typeInto(page, 'jellyseerrUrls', 'http://127.0.0.1:5055/other');
    await until('it waits for Apply', () => waiting.textContent !== '');
    const told = waiting.firstChild;
    flip(page, 'showFileSizes');
    await saved(page);
    assert.match(card.textContent, /(On → Off|Off → On) · saved$/);
    flip(page, 'syncJellyseerrWatchlist');
    await saved(page);
    assert.match(card.textContent, /^Seerr/);
    typeInto(page, 'ElsewhereCustomBrandingText', `x${EMOJI.join(' ')}`);
    await until('the greeting is saved', () => /\u2764/u.test(card.textContent));
    document.getElementById('jeChangesToggle').click();
    assert.equal(rows(document).length, 3);
    const bare = [], texts = document.createTreeWalker(document.getElementById('JellyfinEnhancedPage'), window.NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) if (/[\u2190\u2192\u22ee\u25a0-\u27bf]/.test(texts.currentNode.data) && !texts.currentNode.parentElement.closest('.je-sign, script, style')) bare.push(texts.currentNode.data.trim());
    assert.deepEqual(bare, []);
    assert.deepEqual([...card.querySelectorAll('.je-sign')].slice(-EMOJI.length).map((e) => e.textContent), [...EMOJI], 'an emoji stays whole');
    assert.equal(waiting.firstChild, told, 'the same words stay where they are');
    typeInto(page, 'ElsewhereCustomBrandingText', 'x'.repeat(28) + '\u{1f37f} and more');
    await until('a long text is cut after a whole sign', () => card.textContent.includes('x\u{1f37f}…'));
    assert.match(readFileSync(new URL('../../../../Jellyfin.Plugin.JellyfinEnhanced/Configuration/admin/autosave.css', import.meta.url), 'utf8'), /\.je-sign \{ font-family: sans-serif; \}/);
});

test('the list undoes one change, or everything back to a change', async (t) => {
    const page = await openPage(t, filled);
    const { document } = page;
    for (const id of ['showFileSizes', 'showAudioLanguages', 'showFileSizes']) {
        flip(page, id);
        await saved(page);
    }
    document.getElementById('jeChangesToggle').click();
    // Newest first. The oldest cannot be undone alone: the newest changed the same setting.
    assert.deepEqual(rows(document).map(rowButtons), [['Undo'], ['Undo', 'Undo this and everything above'], ['Undo this and everything above']]);
    await click(page, button(rows(document)[1], 'Undo'));
    assert.equal(page.server.config.ShowAudioLanguages, filled.ShowAudioLanguages);
    assert.equal(rows(document).length, 2);
    await click(page, button(rows(document)[1], 'Undo this and everything above'));
    assert.equal(page.server.config.ShowFileSizes, filled.ShowFileSizes);
    assert.equal(rows(document).length, 0);
});

test('the history panel says where each change was made, holds Apply while open, and can undo them all', async (t) => {
    const page = await openPage(t, filled);
    const { window, document } = page;
    const toggle = document.getElementById('jeChangesToggle');
    const panel = document.getElementById('jePanel');
    const held = document.getElementById('jeHeld');
    flip(page, 'showFileSizes');
    await saved(page);
    flip(page, 'showAudioLanguages');
    await saved(page);
    assert.equal(panel.hidden, true);
    await click(page, toggle);
    assert.equal(panel.hidden, false);
    const oldest = rows(document)[1];
    assert.equal(oldest.querySelector('b').textContent, 'Show file sizes');
    assert.match(oldest.querySelector('small').textContent, /^Display › UI Preferences · just now$/);
    assert.deepEqual([...oldest.querySelectorAll('.je-changes-chip')].map((c) => c.textContent).sort(), ['Off', 'On']);

    typeInto(page, 'JellyseerrApiKey', 'another');
    await saved(page);
    assert.ok(panel.contains(held) && !held.hidden, 'what waits for Apply is in the open panel');
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(panel.hidden, true);
    assert.ok(!panel.contains(held) && !held.hidden, 'and back in the corner once it is closed');
    await click(page, document.getElementById('jeDiscardBtn'));

    await click(page, toggle);
    await click(page, document.getElementById('jeUndoAllBtn'));
    assert.equal(page.server.config.ShowFileSizes, filled.ShowFileSizes);
    assert.equal(page.server.config.ShowAudioLanguages, filled.ShowAudioLanguages);
    assert.equal(rows(document).length, 0);
    await click(page, document.getElementById('jePanelClose'));
    assert.equal(panel.hidden, true);
});

test('Undo right after an edit saves the edit first, then undoes it', async (t) => {
    const page = await openPage(t, filled);
    let asked = 0;
    page.window.JEAdmin.confirm = async () => { asked++; return true; };
    typeInto(page, 'customPluginLinks', 'first');
    await saved(page);
    typeInto(page, 'customPluginLinks', 'second');
    await click(page, page.document.getElementById('jeUndoBtn'));
    assert.equal(page.server.config.CustomPluginLinks, 'first');
    assert.equal(asked, 0, 'the administrator\'s own edit is not reported as someone else\'s');
    assert.equal(rows(page.document).length, 0, 'the history is closed');
    assert.equal(page.document.querySelector('#jeChangesToggle .je-changes-count').textContent, '1');
});

/** Undo the latest change, and stop where the server has undone it and the page has not heard of it yet. */
async function undoUpToAnswer(page, setting, meanwhile = () => {}) {
    const send = page.window.ApiClient.ajax;
    let answer;
    page.window.ApiClient.ajax = async (o) => {
        const result = await send(o);
        if (o.type === 'POST' && setting in (JSON.parse(o.data).Changes ?? {})) await new Promise((resolve) => { answer = resolve; });
        return result;
    };
    page.document.getElementById('jeUndoBtn').click();
    meanwhile();
    await until('the server has undone it', () => answer);
    return { end() { page.window.ApiClient.ajax = send; answer(); } };
}

test('Undo is on screen with the answer to it: nothing else is asked for, and only what it reverts is drawn again', async (t) => {
    const page = await openPage(t, filled);
    const { document } = page;
    flip(page, 'showFileSizes');
    await saved(page);
    const list = document.querySelector('.spoilerAutoEnableLibrary');
    const asked = [];
    const { ajax, getPluginConfiguration } = page.window.ApiClient;
    page.window.ApiClient.ajax = (o) => { asked.push(o.type); return ajax(o); };
    page.window.ApiClient.getPluginConfiguration = (...args) => { asked.push('configuration'); return getPluginConfiguration(...args); };
    await click(page, document.getElementById('jeUndoBtn'));
    assert.equal(document.getElementById('showFileSizes').checked, filled.ShowFileSizes);
    assert.deepEqual(asked, ['POST']);
    assert.equal(document.querySelector('.spoilerAutoEnableLibrary'), list, 'a list that has nothing to do with it stays');
    await saved(page);
    assert.deepEqual(asked, ['POST'], 'and it is not taken for a change');
    // The next change is compared with what the undo stored.
    flip(page, 'showFileSizes');
    await saved(page);
    assert.equal(page.server.config.ShowFileSizes, !filled.ShowFileSizes);
});

test('Undo leaves an entry that was refused in its box, and goes on saying why', async (t) => {
    const page = await openPage(t, filled);
    const { document } = page;
    const said = () => document.getElementById('jeChangesText').textContent;
    flip(page, 'showFileSizes');
    await saved(page);
    typeInto(page, 'jellyseerrUrls', 'seerr.local:5055');
    await saved(page);
    assert.match(said(), /http/);
    await click(page, document.getElementById('jeUndoBtn'));
    await saved(page);
    assert.equal(page.server.config.ShowFileSizes, filled.ShowFileSizes);
    assert.equal(document.getElementById('jellyseerrUrls').value, 'seerr.local:5055');
    assert.match(said(), /http/, 'it is not stored, and the page says so');
    typeInto(page, 'jellyseerrUrls', filled.JellyseerrUrls);
    await saved(page);
    assert.doesNotMatch(said(), /http/);
});

test('a mistyped address and the key typed for it do not hold Undo back and stay as they were typed; what can be applied does hold it back', async (t) => {
    const page = await openPage(t, filled);
    const { document } = page, told = [], box = (id) => document.getElementById(id).value;
    page.window.JEAdmin.alert = async (what) => { told.push(what.title); };
    flip(page, 'showFileSizes');
    await saved(page);
    typeInto(page, 'jellyseerrUrls', 'seerr.local:5055');
    typeInto(page, 'JellyseerrApiKey', 'a-new-key');
    await saved(page);
    await click(page, document.getElementById('jeUndoBtn'));
    await saved(page);
    assert.deepEqual([told, page.server.config.ShowFileSizes], [[], filled.ShowFileSizes]);
    assert.deepEqual([box('jellyseerrUrls'), box('JellyseerrApiKey')], ['seerr.local:5055', 'a-new-key']);
    assert.equal(page.server.config.JellyseerrApiKey, filled.JellyseerrApiKey, 'nothing of it is stored');
    assert.equal(document.getElementById('jeHeld').hidden, false, 'and it is not forgotten');
    // The address is one now: both can be applied, and are to be applied or discarded before an Undo.
    flip(page, 'showFileSizes');
    typeInto(page, 'jellyseerrUrls', 'http://seerr.local:5055');
    await saved(page);
    await click(page, document.getElementById('jeUndoBtn'));
    await saved(page);
    assert.deepEqual([told, page.server.config.ShowFileSizes], [['Apply or discard first'], !filled.ShowFileSizes]);
});

test('Undo that makes an entry one that is refused says so: MDBList Ratings on again, and no source ticked', async (t) => {
    const page = await openPage(t, { ...filled, MdblistRatingsEnabled: true });
    const { document } = page;
    const said = () => document.getElementById('jeChangesText').textContent;
    const ticked = () => [...document.querySelectorAll('#mdblistRatingsSourcesAdmin .je-mdblist-source-toggle')].filter((box) => box.checked);
    for (const box of ticked()) { box.checked = false; box.dispatchEvent(new page.window.Event('change', { bubbles: true })); }
    await saved(page);
    assert.match(said(), /No MDBList rating sources/);
    flip(page, 'mdblistRatingsEnabled');
    await saved(page);
    assert.doesNotMatch(said(), /No MDBList rating sources/);
    await click(page, document.getElementById('jeUndoBtn'));
    await saved(page);
    assert.equal(page.server.config.MdblistRatingsEnabled, true);
    assert.equal(ticked().length, 0);
    assert.match(said(), /No MDBList rating sources/);
});

test('Undo leaves automatic movie requests without a trigger as they were refused', async (t) => {
    // With Seerr and a TMDB key: without them nobody can switch the triggers.
    const page = await openPage(t, { ...filled, JellyseerrEnabled: true, JellyseerrUrls: 'http://seerr.test:5055', JellyseerrApiKey: 'key', TMDB_API_KEY: 'key', AutoMovieRequestEnabled: true, AutoMovieRequestTriggerType: 'OnStart' });
    const { document } = page;
    const said = () => document.getElementById('jeChangesText').textContent;
    flip(page, 'showFileSizes');
    await saved(page);
    flip(page, 'autoMovieRequestTriggerOnStart');
    await saved(page);
    assert.match(said(), /need a trigger/);
    await click(page, document.getElementById('jeUndoBtn'));
    await saved(page);
    assert.equal(page.server.config.ShowFileSizes, filled.ShowFileSizes);
    assert.equal(document.getElementById('autoMovieRequestTriggerOnStart').checked, false);
    assert.match(said(), /need a trigger/);
});

test('Undo on a page whose settings could not be read reads them: what was switched meanwhile is not taken for stored', async (t) => {
    const page = await openPage(t, filled);
    const { document } = page;
    flip(page, 'showFileSizes');
    await saved(page);
    const read = page.window.ApiClient.getPluginConfiguration;
    page.window.ApiClient.getPluginConfiguration = async () => { throw new Error('down'); };
    document.getElementById('JellyfinEnhancedPage').dispatchEvent(new page.window.Event('pageshow'));
    await page.settle();
    assert.match(document.getElementById('jeChangesText').textContent, /did not load/);
    assert.notEqual(document.getElementById('je-probe-warning-msg').textContent, '');
    flip(page, 'showAudioLanguages');
    page.window.ApiClient.getPluginConfiguration = read;
    await click(page, document.getElementById('jeUndoBtn'));
    await saved(page);
    assert.equal(page.server.config.ShowFileSizes, filled.ShowFileSizes);
    assert.equal(document.getElementById('showAudioLanguages').checked, page.server.config.ShowAudioLanguages, 'the page shows what is stored');
    assert.doesNotMatch(document.getElementById('jeChangesText').textContent, /did not load/);
    assert.equal(document.getElementById('je-probe-warning-msg').textContent, '');
});

test('what is changed while an undo runs is kept and saved', async (t) => {
    const page = await openPage(t, filled);
    const { document } = page;
    flip(page, 'showFileSizes');
    await saved(page);
    const undo = await undoUpToAnswer(page, 'ShowFileSizes', () => flip(page, 'showAudioLanguages'));
    typeInto(page, 'customPluginLinks', 'while it was saved');
    typeInto(page, 'DefaultLanguage', '');
    undo.end();
    await saved(page);
    assert.equal(page.server.config.ShowFileSizes, filled.ShowFileSizes, 'the undo went through');
    assert.equal(document.getElementById('showFileSizes').checked, filled.ShowFileSizes);
    assert.equal(page.server.config.ShowAudioLanguages, !filled.ShowAudioLanguages);
    assert.equal(document.getElementById('showAudioLanguages').checked, !filled.ShowAudioLanguages);
    assert.equal(page.server.config.CustomPluginLinks, 'while it was saved');
    assert.equal(page.server.config.DefaultLanguage, '');
});

test('while an undo is on its way, a key typed keeps waiting for Apply and the undone setting can be changed again', async (t) => {
    const page = await openPage(t, filled);
    const { document } = page;
    const asked = [];
    page.window.JEAdmin.confirm = async (message) => { asked.push(message); return true; };
    typeInto(page, 'customPluginLinks', 'first');
    await saved(page);
    const undo = await undoUpToAnswer(page, 'CustomPluginLinks');
    typeInto(page, 'customPluginLinks', 'second');
    typeInto(page, 'JellyseerrApiKey', 'typed-meanwhile');
    flip(page, 'maintenanceModeEnabled');
    undo.end();
    await saved(page);
    assert.equal(page.server.config.CustomPluginLinks, 'second');
    assert.deepEqual(asked, [], 'the undo is not reported as someone else\'s change');
    assert.equal(document.getElementById('JellyseerrApiKey').value, 'typed-meanwhile');
    assert.equal(document.getElementById('maintenanceModeEnabled').checked, !filled.MaintenanceModeEnabled);
    assert.equal(document.getElementById('jeHeld').hidden, false);
    assert.equal(page.server.config.JellyseerrApiKey, filled.JellyseerrApiKey);
    await click(page, document.getElementById('jeApplyBtn'));
    assert.equal(page.server.config.JellyseerrApiKey, 'typed-meanwhile');
    assert.equal(page.server.config.MaintenanceModeEnabled, !filled.MaintenanceModeEnabled);
});

test('a list changed while an undo is on its way keeps the change', async (t) => {
    const page = await openPage(t, { ...filled, SpoilerAutoEnableLibraryIds: '' });
    const box = () => page.document.querySelector('.spoilerAutoEnableLibrary');
    flip(page, 'showFileSizes');
    await saved(page);
    const undo = await undoUpToAnswer(page, 'ShowFileSizes');
    box().checked = true;
    box().dispatchEvent(new page.window.Event('change', { bubbles: true }));
    undo.end();
    await saved(page);
    assert.equal(box().checked, true);
    assert.equal(page.server.config.SpoilerAutoEnableLibraryIds, filled.SpoilerAutoEnableLibraryIds);
});

test('a list that fills in while an undo is on its way is not taken for a change', async (t) => {
    const gone = '44444444444444444444444444444444';
    const stored = { ...filled, JellyseerrImportBlockedUsers: `${filled.JellyseerrImportBlockedUsers},${gone}` };
    const page = await openPage(t, stored);
    const usersNow = page.window.ApiClient.getUsers;
    let users;
    page.window.ApiClient.getUsers = () => new Promise((resolve) => { users = () => resolve(usersNow()); });
    page.document.getElementById('JellyfinEnhancedPage').dispatchEvent(new page.window.Event('pageshow'));
    await page.settle();
    flip(page, 'showFileSizes');
    await saved(page);
    const undo = await undoUpToAnswer(page, 'ShowFileSizes');
    users();
    await page.settle();
    page.window.ApiClient.getUsers = usersNow;
    undo.end();
    await saved(page);
    assert.equal(page.document.getElementById('jeHeld').hidden, true);
    assert.equal(page.server.config.JellyseerrImportBlockedUsers, stored.JellyseerrImportBlockedUsers);
});
