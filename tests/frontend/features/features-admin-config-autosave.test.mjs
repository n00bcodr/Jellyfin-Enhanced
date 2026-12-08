// Saving as settings are changed: what is sent, Undo, the history panel and what waits for Apply.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootConfigPage, change, serverLists } from '../helpers/config-page.mjs';
import { filled } from '../helpers/config-page-filled.mjs';

const flip = ({ window, document }, id) => {
    const box = document.getElementById(id);
    box.checked = !box.checked;
    box.dispatchEvent(new window.Event('change', { bubbles: true }));
    return box.checked;
};
// Past the 400 ms the page waits before saving.
const saved = async (page) => { await new Promise((r) => setTimeout(r, 600)); await page.settle(); };
const click = async (page, el) => { el.click(); await page.settle(); await page.settle(); };
const rows = (document) => [...document.querySelectorAll('#jeChangesList .je-changes-row')];
const rowButtons = (row) => [...row.querySelectorAll('button')].map((b) => b.textContent);
const button = (row, text) => [...row.querySelectorAll('button')].find((b) => b.textContent === text);

test('a change saves by itself, naming only what changed and the value it replaced', async (t) => {
    const page = await bootConfigPage(t, filled);
    const on = flip(page, 'showFileSizes');
    await saved(page);
    assert.deepEqual(page.patches, [{ Changes: { ShowFileSizes: on }, Expected: { ShowFileSizes: !on } }]);
    assert.match(page.document.getElementById('jeChangesText').textContent, /Show file sizes.*saved/);
});

test('Undo reverses the latest change, one at a time, back to where the visit started', async (t) => {
    const page = await bootConfigPage(t, filled);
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

test('the list undoes one change, or everything back to a change', async (t) => {
    const page = await bootConfigPage(t, filled);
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
    const page = await bootConfigPage(t, filled);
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

test('server addresses, keys, maintenance mode and usage statistics wait for Apply', async (t) => {
    const page = await bootConfigPage(t, filled);
    const { window, document } = page;
    const key = document.getElementById('JellyseerrApiKey');
    key.value = 'new-key';
    key.dispatchEvent(new window.Event('change', { bubbles: true }));
    await saved(page);
    assert.deepEqual(page.patches, []);
    assert.equal(document.getElementById('jeHeld').hidden, false);
    await click(page, document.getElementById('jeApplyBtn'));
    assert.equal(page.server.config.JellyseerrApiKey, 'new-key');
    assert.equal(document.getElementById('jeHeld').hidden, true);
    assert.equal(document.getElementById('jeChangesBar').hidden, true, 'an applied change is not offered for undo');
});

test('Discard puts back what is stored', async (t) => {
    const page = await bootConfigPage(t, filled);
    const on = flip(page, 'maintenanceModeEnabled');
    await saved(page);
    assert.deepEqual(page.patches, []);
    await click(page, page.document.getElementById('jeDiscardBtn'));
    assert.equal(page.document.getElementById('maintenanceModeEnabled').checked, !on);
    assert.equal(page.document.getElementById('jeHeld').hidden, true);
});

test('leaving the page is questioned only while something is not saved', async (t) => {
    const page = await bootConfigPage(t, filled);
    const { window, document } = page;
    const leaving = () => { const e = new window.Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; };
    // Past the once a second look at the form, which takes in what filled in after loading.
    const quiet = async () => { await new Promise((r) => setTimeout(r, 1700)); await page.settle(); };
    await quiet();
    assert.equal(leaving(), false);
    // Typed, and the box not left yet: no change event has fired.
    document.getElementById('JellyseerrApiKey').value = 'half-typed';
    assert.equal(leaving(), true);
    await click(page, document.getElementById('jeDiscardBtn'));
    await quiet();
    assert.equal(leaving(), false);
    flip(page, 'showFileSizes');
    assert.equal(leaving(), true, 'the save has not been sent yet');
    await saved(page);
    assert.equal(leaving(), false);
});

const typeInto = ({ window, document }, id, value) => change(window, document.getElementById(id), value);

test('maintenance mode can be switched on again after the server switched it off', async (t) => {
    const page = await bootConfigPage(t, { ...filled, MaintenanceModeEnabled: true });
    // The timed window ends while the page is open, and an unrelated change is saved.
    page.server.config.MaintenanceModeEnabled = false;
    flip(page, 'showFileSizes');
    await saved(page);
    assert.equal(page.document.getElementById('maintenanceModeEnabled').checked, false);
    flip(page, 'maintenanceModeEnabled');
    await saved(page);
    assert.equal(page.document.getElementById('maintenanceModeEnabled').checked, true);
    assert.equal(page.document.getElementById('jeHeld').hidden, false, 'it waits for Apply');
});

test('Undo right after an edit saves the edit first, then undoes it', async (t) => {
    const page = await bootConfigPage(t, filled);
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

test('a setting the server refuses is named and does not hold back the others', async (t) => {
    const page = await bootConfigPage(t, filled);
    const send = page.window.ApiClient.ajax;
    page.window.ApiClient.ajax = async (o) => {
        if (o.type === 'POST' && 'ShowFileSizes' in JSON.parse(o.data).Changes) throw { status: 400, json: async () => ({ error: 'not accepted here' }) };
        return send(o);
    };
    flip(page, 'showFileSizes');
    flip(page, 'showAudioLanguages');
    await saved(page);
    assert.notEqual(page.server.config.ShowAudioLanguages, filled.ShowAudioLanguages);
    assert.equal(page.server.config.ShowFileSizes, filled.ShowFileSizes);
    assert.match(page.document.getElementById('jeChangesText').textContent, /Show file sizes was not saved: not accepted here/);
});

test('a page whose settings did not load says that nothing is saved', async (t) => {
    const page = await bootConfigPage(t, filled);
    page.window.ApiClient.getPluginConfiguration = async () => { throw new Error('down'); };
    page.document.getElementById('JellyfinEnhancedPage').dispatchEvent(new page.window.Event('pageshow'));
    await page.settle();
    assert.match(page.document.getElementById('jeChangesText').textContent, /did not load/);
    assert.equal(page.document.getElementById('jeChangesBar').hidden, false);
});

test('opening the page saves nothing when stored selections name things deleted since', async (t) => {
    const gone = '44444444444444444444444444444444';
    const page = await bootConfigPage(t, {
        ...filled,
        MaintenanceModeAffectedUsers: JSON.stringify([serverLists.userId, gone]),
        JellyseerrImportBlockedUsers: `${serverLists.userId},${gone}`,
        SpoilerAutoEnableLibraryIds: `${serverLists.libraryId},${gone}`,
    });
    await new Promise((r) => setTimeout(r, 1700));
    await saved(page);
    assert.deepEqual(page.patches, []);
    assert.equal(page.document.getElementById('jeHeld').hidden, true);
});

test('what another administrator changed meanwhile is asked about, not overwritten', async (t) => {
    const page = await bootConfigPage(t, filled);
    const select = page.document.getElementById('DefaultLanguage');
    page.server.config.DefaultLanguage = 'en';
    page.window.JEAdmin.confirm = async () => false;
    select.value = '';
    select.dispatchEvent(new page.window.Event('change', { bubbles: true }));
    await saved(page);
    assert.equal(page.server.config.DefaultLanguage, 'en');
    assert.equal(select.value, 'en', 'the page shows what is stored');
});

test('a change saved meanwhile to another setting is left alone', async (t) => {
    const page = await bootConfigPage(t, filled);
    page.server.config.ShowAudioLanguages = !filled.ShowAudioLanguages;
    flip(page, 'showFileSizes');
    await saved(page);
    assert.equal(page.server.config.ShowAudioLanguages, !filled.ShowAudioLanguages);
});
