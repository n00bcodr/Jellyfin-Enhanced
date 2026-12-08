// Saving as settings are changed: what is sent, and what is left alone or reported.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootConfigPage, serverLists } from '../helpers/config-page.mjs';
import { filled } from '../helpers/config-page-filled.mjs';
import { flip, saved } from '../helpers/config-page-autosave.mjs';

test('a change saves by itself, naming only what changed and the value it replaced', async (t) => {
    const page = await bootConfigPage(t, filled);
    const on = flip(page, 'showFileSizes');
    await saved(page);
    assert.deepEqual(page.patches, [{ Changes: { ShowFileSizes: on }, Expected: { ShowFileSizes: !on } }]);
    assert.match(page.document.getElementById('jeChangesText').textContent, /Show file sizes.*saved/);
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
