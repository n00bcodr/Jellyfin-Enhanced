// Undo and the history panel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootConfigPage } from '../helpers/config-page.mjs';
import { filled } from '../helpers/config-page-filled.mjs';
import { flip, typeInto, saved, click, rows } from '../helpers/config-page-autosave.mjs';

const rowButtons = (row) => [...row.querySelectorAll('button')].map((b) => b.textContent);
const button = (row, text) => [...row.querySelectorAll('button')].find((b) => b.textContent === text);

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
