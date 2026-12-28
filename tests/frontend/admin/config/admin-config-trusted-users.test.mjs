// je-test: with admin-cfg-1
// The Trusted Users card (upstream 19a262624, #1180): who it offers, what it stores, and what it must never empty.
import test from 'node:test';
import assert from 'node:assert/strict';
import { shareConfigPage, serverLists } from '../../helpers/config-page.mjs';
import { filled } from '../../helpers/config-page-filled.mjs';
import { saved, typeInto } from '../../helpers/config-page-autosave.mjs';

const openPage = shareConfigPage();
const id = letter => letter.repeat(32);
const dashed = value => value.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-').toUpperCase();
// The server's list of everyone but the administrators (JeAdminController.GetMaintenanceModeUsers), which the maintenance card shows too.
const users = [
    { Id: id('c'), Username: 'Zoe', HasImage: false },
    { Id: dashed(id('a')), Username: '<img src=x onerror=alert(1)>', HasImage: false },
];

/** Show the page again, reading the users from `getUsers`. */
async function shownWith(page, getUsers) {
    const { ajax } = page.window.ApiClient;
    page.window.ApiClient.ajax = request => (request.url.endsWith('/JellyfinEnhanced/MaintenanceMode/Users') ? getUsers() : ajax(request));
    page.document.getElementById('JellyfinEnhancedPage').dispatchEvent(new page.window.Event('pageshow'));
    await page.settle();
}
const list = page => page.document.getElementById('trustedUsersContainer');
const boxes = page => [...list(page).querySelectorAll('.trustedUserCheckbox')];
const count = page => page.document.getElementById('trustedUsersCount').textContent;
const tick = (page, box, on) => { box.checked = on; box.dispatchEvent(new page.window.Event('change', { bubbles: true })); };

test('the card offers non-administrators by name, as text, with the stored ones ticked', async t => {
    const page = await openPage(t, { ...filled, TrustedUsers: ` ${dashed(id('c'))} ,\n` });
    await shownWith(page, async () => users);
    assert.deepEqual([...list(page).querySelectorAll('label')].map(label => label.textContent), ['<img src=x onerror=alert(1)>', 'Zoe']);
    assert.equal(list(page).querySelector('img'), null);
    assert.deepEqual(boxes(page).map(box => box.checked), [false, true]);
    assert.equal(count(page), '(1 allowed)');
});

test('ticking and unticking users saves exactly the ticked ids', async t => {
    const page = await openPage(t, { ...filled, TrustedUsers: '', MaintenanceModeAffectedUsers: JSON.stringify([id('c')]) });
    await shownWith(page, async () => users);
    assert.equal(count(page), '(none)');
    const [first, second] = boxes(page);
    tick(page, first, true);
    tick(page, second, true);
    await saved(page);
    assert.equal(page.server.config.TrustedUsers, `${id('a')},${id('c')}`);
    assert.equal(count(page), '(2 allowed)');
    assert.equal(page.document.getElementById('jeChangesText').textContent, 'Trusted UsersChanged · saved', 'no ids of users');
    tick(page, first, false);
    tick(page, second, false);
    await saved(page);
    assert.equal(page.server.config.TrustedUsers, '', 'unticking everyone empties the list');
});

const unloaded = {
    'fails to load': async () => { throw new Error('unavailable'); },
    'is still loading': () => new Promise(() => {}),
    'is empty': async () => [],
    'is not a list': async () => ({ error: 'proxy' }),
};
for (const [state, getUsers] of Object.entries(unloaded)) test(`while the user list ${state}, a save keeps the stored trusted users`, async t => {
    const stored = `${serverLists.userId},${id('c')}`;
    const page = await openPage(t, { ...filled, TrustedUsers: stored });
    await shownWith(page, getUsers);
    assert.equal(boxes(page).length, 0);
    typeInto(page, 'DefaultLanguage', '');
    await saved(page);
    assert.deepEqual(page.patches.map(patch => Object.keys(patch.Changes)), [['DefaultLanguage']]);
    assert.equal(page.server.config.TrustedUsers, stored);
    assert.equal(list(page).textContent, { 'is still loading': 'Loading users...', 'is empty': 'No non-admin users found.' }[state] ?? 'Could not load users.');
});

test('a user list that arrives after a newer one does not draw over it', async t => {
    const page = await openPage(t, { ...filled, TrustedUsers: '' });
    const answers = [];
    const later = () => new Promise(resolve => { answers.push(resolve); });
    await shownWith(page, later);
    const old = answers.splice(0);
    await shownWith(page, later);
    answers.forEach(answer => answer(users));
    await page.settle();
    old.forEach(answer => answer([]));
    await page.settle();
    assert.equal(boxes(page).length, 2);
});
