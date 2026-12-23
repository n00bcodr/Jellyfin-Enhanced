// Leaving the configuration page with changes that wait for Apply, and keyboard focus in its dialogs and phone menu.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { bootConfigPage, change, configDir } from '../helpers/config-page.mjs';

const stored = { JellyseerrUrls: 'http://seerr.test', JellyseerrImportBlockedUsers: '', ShowFileSizes: false, Shortcuts: [] };
const address = 'http://new.test';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const typeAddress = async (page) => {
    change(page.window, page.document.getElementById('jellyseerrUrls'), address);
    await wait(500);
    await page.settle();
};
const addLink = ({ document }, href) => {
    const link = document.createElement('a');
    link.href = href;
    document.body.appendChild(link);
    let followed = 0;
    link.addEventListener('click', (e) => { followed++; e.preventDefault(); });
    return { link, followed: () => followed };
};
const press = ({ window, document }, key, shiftKey = false) => {
    const e = new window.KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });
    document.activeElement.dispatchEvent(e);
    return e.defaultPrevented;
};

test('a link to another page asks before dropping what waits for Apply', async (t) => {
    const page = await bootConfigPage(t, stored);
    const { window, document } = page;
    const { link, followed } = addLink(page, '#/dashboard');
    link.click();
    await page.settle();
    assert.equal(followed(), 1, 'nothing waits, so the link just works');

    await typeAddress(page);
    const asked = [];
    let answer = false;
    window.JEAdmin.confirm = async (message) => { asked.push(message); return answer; };
    link.click();
    await page.settle();
    assert.equal(followed(), 1);
    assert.equal(asked.length, 1);
    assert.equal(document.getElementById('jeHeld').hidden, false, 'staying keeps the change');

    // A link within the page is not leaving.
    addLink(page, '#/configurationpage?name=Jellyfin%20Enhanced&tab=seerr').link.click();
    await page.settle();
    assert.equal(asked.length, 1);

    answer = true;
    link.click();
    await page.settle();
    assert.equal(followed(), 2);
    assert.equal(window.jeKeptChanges, null);
    assert.deepEqual(page.patches, []);
});

test('a link followed right after a change waits for it to be saved', async (t) => {
    const page = await bootConfigPage(t, stored);
    const { link, followed } = addLink(page, '#/dashboard');
    const box = page.document.getElementById('showFileSizes');
    box.checked = true;
    box.dispatchEvent(new page.window.Event('change', { bubbles: true }));
    link.click();
    assert.equal(followed(), 0);
    await page.settle();
    assert.equal(followed(), 1);
    assert.equal(page.server.config.ShowFileSizes, true);
});

test('changes waiting for Apply are back after returning, and can be applied or discarded', async (t) => {
    const page = await bootConfigPage(t, stored);
    const { window, document } = page;
    const back = async () => { document.getElementById('JellyfinEnhancedPage').dispatchEvent(new window.Event('pageshow')); await page.settle(); };
    const input = () => document.getElementById('jellyseerrUrls');
    // The list of users arrives after the page shows, and the selection put back must survive that.
    const user = document.querySelector('.blockedUserCheckbox');
    user.checked = true;
    user.dispatchEvent(new window.Event('change', { bubbles: true }));
    await typeAddress(page);
    await back();
    assert.equal(input().value, address);
    assert.equal(document.querySelector('.blockedUserCheckbox').checked, true);
    assert.equal(document.getElementById('jeHeld').hidden, false);
    assert.deepEqual(page.patches, [], 'nothing was applied by itself');

    document.getElementById('jeApplyBtn').click();
    await page.settle();
    assert.equal(page.server.config.JellyseerrUrls, address);
    assert.notEqual(page.server.config.JellyseerrImportBlockedUsers, '');
    assert.equal(document.getElementById('jeHeld').hidden, true);

    change(window, input(), 'http://other.test');
    await wait(500);
    await page.settle();
    document.getElementById('jeDiscardBtn').click();
    await page.settle();
    await back();
    assert.equal(input().value, address);
    assert.equal(document.getElementById('jeHeld').hidden, true);
});

test('changes left by one administrator are not shown to another', async (t) => {
    const page = await bootConfigPage(t, stored);
    await typeAddress(page);
    page.window.ApiClient.getCurrentUserId = () => 'someone else';
    page.document.getElementById('JellyfinEnhancedPage').dispatchEvent(new page.window.Event('pageshow'));
    await page.settle();
    assert.equal(page.document.getElementById('jellyseerrUrls').value, stored.JellyseerrUrls);
});

test('leaving by a button says that the changes still wait', async (t) => {
    const page = await bootConfigPage(t, stored);
    const said = [];
    page.window.Dashboard.alert = (message) => said.push(message);
    await wait(1100);
    await typeAddress(page);
    page.document.getElementById('JellyfinEnhancedPage').classList.add('hide');
    await wait(2200);
    assert.equal(said.length, 1);
    assert.match(said[0], /not applied yet/);
});

test('Tab stays inside an open dialog and the phone menu', async (t) => {
    const page = await bootConfigPage(t, stored);
    const { window, document } = page;
    const nav = document.querySelector('.jea-nav');
    const toggle = document.querySelector('.jea-nav-toggle');
    toggle.focus();
    toggle.click();
    assert.ok(nav.contains(document.activeElement) && document.activeElement !== toggle, 'focus moves into the menu');
    nav.querySelector('.jea-drawer-close').focus();
    assert.equal(press(page, 'Tab', true), true);
    assert.ok(nav.contains(document.activeElement));
    press(page, 'Escape');
    assert.equal(document.activeElement, toggle);

    // bootConfigPage answers questions by itself; a fresh engine asks them.
    window.eval(readFileSync(join(configDir, 'jeAdmin.js'), 'utf8'));
    const answer = window.JEAdmin.confirm('Sure?', 'Question', false, { yes: 'Leave', no: 'Stay' });
    const [no, yes] = document.querySelectorAll('.jea-dialog button');
    assert.deepEqual([no.textContent, yes.textContent], ['Stay', 'Leave']);
    assert.equal(document.activeElement, yes);
    press(page, 'Tab');
    assert.equal(document.activeElement, no);
    press(page, 'Tab', true);
    assert.equal(document.activeElement, yes);
    press(page, 'Escape');
    assert.equal(await answer, false);
    assert.equal(document.activeElement, toggle);
});

test('a user choice put back while the user list is loading stays, and can still be changed', async (t) => {
    const page = await bootConfigPage(t, stored, { lists: 'hang' });
    const { window, document } = page;
    const chosen = JSON.stringify(['33333333333333333333333333333333']);
    window.jeKeptChanges = { user: 'admin', values: { MaintenanceModeAffectedUsers: chosen }, base: { MaintenanceModeAffectedUsers: 'all' } };
    document.getElementById('JellyfinEnhancedPage').dispatchEvent(new window.Event('pageshow'));
    await page.settle();
    const box = document.getElementById('showFileSizes');
    box.checked = true;
    box.dispatchEvent(new window.Event('change', { bubbles: true }));
    await wait(500);
    await page.settle();
    assert.equal(page.server.config.ShowFileSizes, true);
    assert.equal(document.getElementById('jeHeld').hidden, false);
    assert.equal(window.jeKeptChanges.values.MaintenanceModeAffectedUsers, chosen);

    const all = document.getElementById('mmUsers_all');
    all.checked = true;
    all.dispatchEvent(new window.Event('change', { bubbles: true }));
    await wait(500);
    await page.settle();
    assert.equal(window.jeKeptChanges?.values.MaintenanceModeAffectedUsers ?? 'all', 'all');
});
