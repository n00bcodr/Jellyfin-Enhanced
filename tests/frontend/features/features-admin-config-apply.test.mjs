// What waits for Apply: applying and discarding it, and leaving the page while something is not saved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootConfigPage } from '../helpers/config-page.mjs';
import { filled } from '../helpers/config-page-filled.mjs';
import { flip, saved, click, typeInto } from '../helpers/config-page-autosave.mjs';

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

test('Seerr tag patterns wait for Apply, survive reload and report the rejected line', async (t) => {
    const page = await bootConfigPage(t, filled);
    const id = 'jellyseerrAllowedTagExclusionPatterns';
    const patterns = '^JE Arr Tag: \\d+-.+$\n^library:(movies|series)-\\d+$';
    typeInto(page, id, patterns);
    await saved(page);
    assert.deepEqual(page.patches, []);
    await click(page, page.document.getElementById('jeApplyBtn'));
    const reloaded = await bootConfigPage(t, page.server.config);
    assert.equal(reloaded.document.getElementById(id).value, patterns);

    const send = reloaded.window.ApiClient.ajax;
    reloaded.window.ApiClient.ajax = async (options) => {
        if (options.type === 'POST' && JSON.parse(options.data).Changes.JellyseerrAllowedTagExclusionPatterns === 'first\n[') {
            throw { status: 400, json: async () => ({ error: 'Invalid Seerr allowed tag regex on line 2.' }) };
        }
        return send(options);
    };
    typeInto(reloaded, id, 'first\n[');
    await saved(reloaded);
    await click(reloaded, reloaded.document.getElementById('jeApplyBtn'));
    assert.match(reloaded.document.getElementById('jeChangesText').textContent, /line 2/);
    assert.equal(reloaded.server.config.JellyseerrAllowedTagExclusionPatterns, patterns);
    typeInto(reloaded, id, '');
    await saved(reloaded);
    await click(reloaded, reloaded.document.getElementById('jeApplyBtn'));
    assert.equal(reloaded.server.config.JellyseerrAllowedTagExclusionPatterns, '');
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
