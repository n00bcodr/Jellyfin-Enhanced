// Going to another page of Jellyfin with changes that are not applied or not saved yet (upstream fd183fb53), and the
// keyboard in the page's dialogs and its phone menu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootConfigPage, serverLists, shareConfigPage } from '../../helpers/config-page.mjs';
import { filled } from '../../helpers/config-page-filled.mjs';
import { click, flip, saved, typeInto, until } from '../../helpers/config-page-autosave.mjs';
import { openCopy } from '../../helpers/config-page-copies.mjs';

const openShared = shareConfigPage();
const MESSAGE = 'maintenanceModeMessage';
const live = ({ document }) => document.getElementById('JellyfinEnhancedPage');
const box = ({ document }, id) => document.getElementById(id);
const isHeld = (page) => !box(page, 'jeHeld').hidden;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Wire questions and Jellyfin's messages on a booted or shared page. */
function observe(page) {
    const asked = [];
    const said = [];
    page.window.Dashboard.alert = (message) => { said.push(message); };
    page.answer = false;
    page.window.JEAdmin.confirm = async (message, title, danger, labels) => { asked.push({ message, title, labels }); return page.answer; };
    return Object.assign(page, { asked, said });
}

/** A new page with its questions and Jellyfin's messages noted (for tests that drop the page or open another copy). */
async function open(t, stored = filled, options = {}) {
    return observe(await bootConfigPage(t, stored, options));
}

/** The shared page with its questions and Jellyfin's messages noted. */
async function openKept(t, stored = filled, options = {}) {
    return observe(await openShared(t, stored, options));
}

/** The page is opened again: it reads the settings, shows what was kept, and only the save after that says what is wrong with it. */
const told = (page, what) => until(`the page says ${what}`, () => what.test(box(page, 'jeChangesText').textContent));

function addLink({ document }, href) {
    const link = document.createElement('a');
    link.href = href;
    document.body.append(link);
    const followed = [];
    link.addEventListener('click', (e) => { followed.push(e); e.preventDefault(); });
    return { link, followed };
}

/** Jellyfin shows another page and keeps this one, hidden. */
function leave({ window, ...page }) {
    const element = live(page);
    element.dispatchEvent(new window.Event('viewbeforehide'));
    element.classList.add('hide');
}
async function comeBack(page) {
    live(page).classList.remove('hide');
    live(page).dispatchEvent(new page.window.Event('pageshow'));
    await saved(page);
}
/** Jellyfin drops the page: it is out of the document by the time it is told so, and is inserted anew next time. */
function goHome(page) {
    const element = live(page);
    element.remove();
    element.dispatchEvent(new page.window.Event('viewbeforehide'));
    assert.equal(live(page), null, 'the page stays gone');
}

test('a link to another page asks before it drops what waits for Apply', async (t) => {
    const page = await openKept(t);
    const { link, followed } = addLink(page, '#/dashboard');
    link.click();
    assert.equal(followed.length, 1, 'nothing waits, so the link just works');

    typeInto(page, MESSAGE, 'Back at noon');
    await saved(page);
    await click(page, link);
    assert.equal(followed.length, 1);
    assert.equal(page.asked.length, 1);
    assert.match(page.asked[0].message, /Login Page Banner Message/);
    assert.deepEqual({ ...page.asked[0].labels }, { yes: 'Leave', no: 'Stay' });
    assert.ok(isHeld(page), 'staying keeps the change');
    assert.equal(box(page, MESSAGE).value, 'Back at noon');

    // Not leaving: a link within the page, one for a new tab, and one opened in another tab by the administrator.
    await click(page, addLink(page, '#/configurationpage?name=Jellyfin%20Enhanced&tab=seerr').link);
    const other = addLink(page, '#/dashboard').link;
    other.target = '_blank';
    await click(page, other);
    link.dispatchEvent(new page.window.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    await page.settle();
    assert.equal(page.asked.length, 1);

    page.answer = true;
    followed.length = 0;
    await click(page, link);
    assert.equal(followed.length, 1);
    leave(page);
    await comeBack(page);
    assert.equal(box(page, MESSAGE).value, filled.MaintenanceModeMessage);
    assert.equal(isHeld(page), false);
    assert.deepEqual(page.patches, []);
    assert.deepEqual(page.said, []);
});

test('what is typed in a box that was not left is asked about too', async (t) => {
    const page = await openKept(t);
    const { link, followed } = addLink(page, '#/dashboard');
    box(page, 'JellyseerrApiKey').focus();
    box(page, 'JellyseerrApiKey').value = 'half-typed';
    box(page, 'JellyseerrApiKey').dispatchEvent(new page.window.Event('input', { bubbles: true }));
    await click(page, link);
    assert.equal(followed.length, 0);
    assert.equal(page.asked.length, 1);
});

test('a link followed right after a switch was flipped waits for nothing, and the switch is saved', async (t) => {
    const page = await open(t);
    const { link, followed } = addLink(page, '#/dashboard');
    const on = flip(page, 'showFileSizes');
    link.click();
    assert.equal(followed.length, 1);
    goHome(page);
    await until('it is saved', () => page.server.config.ShowFileSizes === on);
    assert.deepEqual(page.asked, []);
    assert.deepEqual(page.said, []);
});

test('changes waiting for Apply are back on return, and can be applied or discarded', async (t) => {
    const page = await openKept(t);
    typeInto(page, MESSAGE, 'Back at noon');
    await saved(page);
    leave(page);
    await comeBack(page);
    assert.equal(box(page, MESSAGE).value, 'Back at noon');
    assert.ok(isHeld(page));
    assert.deepEqual(page.patches, [], 'nothing was applied by itself');

    page.answer = true;
    await click(page, box(page, 'jeApplyBtn'));
    await saved(page);
    assert.equal(page.server.config.MaintenanceModeMessage, 'Back at noon');
    assert.equal(isHeld(page), false);

    typeInto(page, MESSAGE, 'Back at one');
    await saved(page);
    await click(page, box(page, 'jeDiscardBtn'));
    leave(page);
    await comeBack(page);
    assert.equal(box(page, MESSAGE).value, 'Back at noon');
    assert.equal(isHeld(page), false);
});

test('they are back too when Jellyfin dropped the page, with what was still being typed', async (t) => {
    const page = await open(t);
    typeInto(page, MESSAGE, 'Back at noon');
    await saved(page);
    // Typed, and the box not left: no change event ever comes.
    for (const [id, words] of [['spoilerOverviewPlaceholder', 'Not yet'], ['JellyseerrApiKey', 'typed-key']]) {
        box(page, id).value = words;
        box(page, id).dispatchEvent(new page.window.Event('input', { bubbles: true }));
    }
    goHome(page);
    await until('the text is saved', () => page.server.config.SpoilerOverviewPlaceholder === 'Not yet');
    // The browser asks before it closes Jellyfin, and JE before it loads the page again after an update.
    for (const question of ['beforeunload', 'je:unsaved']) {
        const leaving = new page.window.Event(question, { cancelable: true });
        page.window.dispatchEvent(leaving);
        assert.ok(leaving.defaultPrevented, `${question}: what waits would be dropped`);
    }

    // Someone else changed one of them meanwhile: applying asks first.
    page.server.config.MaintenanceModeMessage = 'By someone else';
    await openCopy(page.window);
    await saved(page);
    assert.equal(box(page, MESSAGE).value, 'Back at noon');
    assert.equal(box(page, 'JellyseerrApiKey').value, 'typed-key');
    assert.ok(isHeld(page));
    assert.deepEqual(page.patches.map((p) => p.Changes), [{ SpoilerOverviewPlaceholder: 'Not yet' }]);
    page.asked.length = 0;
    page.answer = true;
    await click(page, box(page, 'jeApplyBtn'));
    await saved(page);
    assert.ok(page.asked.some(({ title, message }) => title === 'Changed elsewhere' && /Login Page Banner Message/.test(message)), JSON.stringify(page.asked));
    assert.equal(page.server.config.MaintenanceModeMessage, 'Back at noon');
    assert.equal(page.server.config.JellyseerrApiKey, 'typed-key');
});

test('what waits for Apply keeps the page also after Jellyfin has given up its copy of the settings, and only while it waits', async (t) => {
    const page = await open(t);
    typeInto(page, MESSAGE, 'Back at noon');
    await saved(page);
    const element = live(page);
    goHome(page);
    // Jellyfin keeps three pages; the fourth takes the place of the oldest.
    element.dispatchEvent(new page.window.Event('viewdestroy'));
    const keeps = () => ['beforeunload', 'je:unsaved'].map((question) => {
        const leaving = new page.window.Event(question, { cancelable: true });
        page.window.dispatchEvent(leaving);
        return leaving.defaultPrevented;
    });
    assert.deepEqual(keeps(), [true, true]);

    await openCopy(page.window);
    await saved(page);
    page.answer = true;
    await click(page, box(page, 'jeApplyBtn'));
    await saved(page);
    assert.equal(page.server.config.MaintenanceModeMessage, 'Back at noon');
    assert.deepEqual(keeps(), [false, false]);
});

test('changes one administrator left are not shown to another', async (t) => {
    const page = await open(t);
    typeInto(page, MESSAGE, 'Back at noon');
    await saved(page);
    goHome(page);
    Object.assign(page.identity, { userId: 'user-b', token: 'token-b' });
    await openCopy(page.window);
    await saved(page);
    assert.equal(box(page, MESSAGE).value, filled.MaintenanceModeMessage);
    assert.equal(isHeld(page), false);
    assert.equal(page.window.jeKeptChanges ?? null, null, 'and they are not kept');
});

test('leaving by a button or Back says once that the changes still wait', async (t) => {
    const page = await open(t);
    leave(page);
    await wait(1000);
    await comeBack(page);
    assert.deepEqual(page.said, [], 'nothing waits');
    typeInto(page, MESSAGE, 'Back at noon');
    await saved(page);
    leave(page);
    await wait(2000);
    assert.equal(page.said.length, 1);
    assert.match(page.said[0], /not applied yet/);
    // Another copy of the settings page is no other page.
    await comeBack(page);
    leave(page);
    await openCopy(page.window);
    await wait(2000);
    assert.equal(page.said.length, 1);
});

test('a change that cannot be saved after the page was left is reported on the page shown then', async (t) => {
    const page = await open(t);
    const send = page.window.ApiClient.ajax;
    page.window.ApiClient.ajax = async (o) => { if (/admin\/settings$/.test(o.url)) throw { status: 503 }; return send(o); };
    flip(page, 'showFileSizes');
    goHome(page);
    await until('it is said', () => page.said.length);
    assert.match(page.said[0], /could not save.*file sizes.*could not be reached/i);
});

test('a page opened while the one before it still saves shows what that stored', async (t) => {
    const page = await open(t);
    const send = page.window.ApiClient.ajax;
    let release;
    page.window.ApiClient.ajax = async (o) => { if (/admin\/settings$/.test(o.url) && !release) await new Promise((resolve) => { release = resolve; }); return send(o); };
    const on = flip(page, 'showFileSizes');
    goHome(page);
    await until('the change is posted', () => release);
    await openCopy(page.window);
    release();
    await saved(page);
    assert.equal(box(page, 'showFileSizes').checked, on);
    assert.deepEqual(page.patches.map((p) => p.Changes), [{ ShowFileSizes: on }]);
});

test('users chosen for maintenance mode come back while their list is still loading, and can be changed again', async (t) => {
    const page = await open(t, { ...filled, MaintenanceModeAffectedUsers: 'all' });
    const chosen = JSON.stringify([serverLists.userId]);
    const pick = (id) => { box(page, id).checked = true; box(page, id).dispatchEvent(new page.window.Event('change', { bubbles: true })); };
    pick('mmUsers_select');
    const [user] = page.document.querySelectorAll('.je-mm-user-cb');
    user.checked = true;
    user.dispatchEvent(new page.window.Event('change', { bubbles: true }));
    await saved(page);
    assert.equal(page.window.jeKeptChanges.values.MaintenanceModeAffectedUsers, chosen);
    goHome(page);
    const { getJSON, ajax } = page.window.ApiClient;
    const never = (url) => (/MaintenanceMode\/Users/.test(url) ? new Promise(() => {}) : null);
    page.window.ApiClient.getJSON = (url) => never(url) ?? getJSON(url);
    page.window.ApiClient.ajax = (o) => never(o.url) ?? ajax(o);
    await openCopy(page.window);
    const on = flip(page, 'showFileSizes');
    await saved(page);
    assert.equal(page.server.config.ShowFileSizes, on);
    assert.ok(isHeld(page));
    assert.equal(page.window.jeKeptChanges.values.MaintenanceModeAffectedUsers, chosen);
    pick('mmUsers_all');
    await saved(page);
    assert.equal(page.window.jeKeptChanges?.values.MaintenanceModeAffectedUsers ?? 'all', 'all');
});

const press = ({ window, document }, key, shiftKey = false) => {
    const event = new window.KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });
    (document.activeElement ?? document.body).dispatchEvent(event);
    return event.defaultPrevented;
};

test('Tab stays inside an open dialog', async (t) => {
    const page = await openShared(t, filled, { confirms: 'shown' });
    const { document } = page;
    const before = box(page, 'showFileSizes');
    before.focus();
    const answer = page.window.JEAdmin.confirm('Sure?', 'Question', false, { yes: 'Leave', no: 'Stay' });
    const [no, yes] = document.querySelectorAll('.jea-dialog button');
    assert.deepEqual([no.textContent, yes.textContent], ['Stay', 'Leave']);
    assert.equal(document.activeElement, yes);
    press(page, 'Tab');
    assert.equal(document.activeElement, no);
    press(page, 'Tab', true);
    assert.equal(document.activeElement, yes);
    before.focus();
    press(page, 'Tab');
    assert.equal(document.activeElement, no, 'focus outside comes back in');
    press(page, 'Escape');
    assert.equal(await answer, false);
    assert.equal(document.activeElement, before);
});

test('the phone menu takes the focus, keeps Tab inside, and gives the focus back', async (t) => {
    const page = await openShared(t, filled, { confirms: 'shown' });
    const { document } = page;
    const toggle = document.querySelector('.jea-nav-toggle');
    const menu = document.querySelector('.je-tab-bar');
    toggle.focus();
    toggle.click();
    assert.ok(document.activeElement.matches('.jellyfin-tab-button.active'), 'focus moves to the section shown');
    menu.querySelector('.jea-drawer-close').focus();
    assert.equal(press(page, 'Tab', true), true);
    assert.ok(menu.contains(document.activeElement));
    // A dialog over the menu has the keyboard: Escape closes that alone.
    const answer = page.window.JEAdmin.confirm('Sure?');
    press(page, 'Escape');
    await answer;
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    press(page, 'Escape');
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(document.activeElement, toggle);
});

test('what still waits when the page is left during Apply is all kept, as it was on screen last', async (t) => {
    const page = await open(t);
    page.answer = true;
    typeInto(page, 'JellyseerrApiKey', 'new-key');
    typeInto(page, 'mdblistApiKey', 'list-1');
    await saved(page);
    const { ajax } = page.window.ApiClient;
    let release;
    const held = new Promise((done) => { release = done; });
    let posting = false;
    page.window.ApiClient.ajax = async (o) => {
        if (o.type === 'POST' && o.url.endsWith('/admin/settings')) {
            posting = true;
            await held;
            if ('JellyseerrApiKey' in JSON.parse(o.data).Changes) throw { status: 400, json: async () => ({ error: 'no' }) };
        }
        return ajax(o);
    };
    box(page, 'jeApplyBtn').click();
    await until('it is being applied', () => posting);
    typeInto(page, 'JellyseerrApiKey', 'newer-key');
    goHome(page);
    release();
    await until('it is applied', () => page.server.config.MdblistApiKey === 'list-1');
    await wait(20);
    await openCopy(page.window);
    await saved(page);
    assert.deepEqual(['JellyseerrApiKey', 'mdblistApiKey'].map((id) => box(page, id).value), ['newer-key', 'list-1']);
    assert.match(box(page, 'jeHeldText').textContent, /Seerr/);
    assert.doesNotMatch(box(page, 'jeHeldText').textContent, /MDBList/i);
});

/** Jellyfin keeps the page and shows it again, or drops it and opens a new one. */
const RETURNS = [
    ['Jellyfin kept the page', leave, comeBack, true],
    ['Jellyfin dropped the page', goHome, async (page) => { await openCopy(page.window); await saved(page); }, false],
];
/** The services whose address the page itself checks, each with the key that belongs to it. */
const SERVICES = [['jellyseerrUrls', 'JellyseerrApiKey'], ['shokoUrl', 'shokoApiKey'], ['reviewTranslationUrl', 'reviewTranslationApiKey']];
const STORED = { ...filled, JellyseerrUrls: 'http://seerr.test:5055', JellyseerrApiKey: 'old', ShokoUrl: 'http://shoko.test', ShokoApiKey: 'old', ReviewTranslationUrl: 'http://libre.test', ReviewTranslationApiKey: 'old' };
const MOVED = SERVICES.map(() => ['moved.test:5055', 'new-key']);
const shownServices = (page) => SERVICES.map((ids) => ids.map((id) => box(page, id).value));
const mistype = (page) => { for (const [address, key] of SERVICES) { typeInto(page, address, 'moved.test:5055'); typeInto(page, key, 'new-key'); } };

for (const [how, away, back, kept] of RETURNS) {
    test(`a mistyped address and the key typed for it are both there on coming back: ${how}`, async (t) => {
        const page = await (kept ? openKept : open)(t, STORED);
        page.answer = true;
        const before = shownServices(page);
        mistype(page);
        await saved(page);
        for (const time of ['once', 'twice']) {
            away(page);
            await wait(20);
            await back(page);
            assert.deepEqual(shownServices(page), MOVED, time);
            await told(page, /Seerr URL\(s\) not saved: moved\.test:5055/);
        }
        await click(page, box(page, 'jeApplyBtn'));
        const { JellyseerrApiKey, ShokoApiKey, ReviewTranslationApiKey } = page.server.config;
        assert.deepEqual([JellyseerrApiKey, ShokoApiKey, ReviewTranslationApiKey], ['old', 'old', 'old'], 'no new key beside an old address');
        await click(page, box(page, 'jeDiscardBtn'));
        await saved(page);
        assert.deepEqual(shownServices(page), before, 'Discard gives both up');
        assert.equal(isHeld(page), false);
    });

    test(`a mistyped address and the key typed for it are both gone after "Leave": ${how}`, async (t) => {
        const page = await (kept ? openKept : open)(t, STORED);
        page.answer = true;
        const before = shownServices(page);
        mistype(page);
        await saved(page);
        const { link, followed } = addLink(page, '#/dashboard');
        await click(page, link);
        assert.deepEqual([page.asked.length, followed.length], [1, 1]);
        away(page);
        await wait(20);
        await back(page);
        assert.deepEqual(shownServices(page), before);
        assert.equal(isHeld(page), false, 'nothing waits');
        assert.equal(box(page, 'jeChangesText').textContent.includes('not saved'), false);
    });
}

test('a mistyped address alone waits like any other change', async (t) => {
    const page = await openKept(t, STORED);
    typeInto(page, 'jellyseerrUrls', 'moved.test:5055');
    // Left at once, before a save has looked at it: what is kept is not called lost.
    leave(page);
    await wait(350);
    assert.equal(page.said.length, 1, String(page.said));
    assert.match(String(page.said), /not applied yet/);
    await comeBack(page);
    assert.equal(box(page, 'jellyseerrUrls').value, 'moved.test:5055');
    assert.ok(isHeld(page));
    page.answer = true;
    await click(page, box(page, 'jeApplyBtn'));
    assert.deepEqual(page.asked, [], 'there is nothing that could be applied');
    assert.match(box(page, 'jeChangesText').textContent, /Seerr URL\(s\) not saved: moved\.test:5055/);
    await click(page, box(page, 'jeDiscardBtn'));
    await saved(page);
    assert.equal(box(page, 'jellyseerrUrls').value, STORED.JellyseerrUrls);
    assert.equal(isHeld(page), false);
});

const EVERYBODY = { ...filled, MaintenanceModeAffectedUsers: 'all', MaintenanceModeEnabled: false };
const selectUsers = (page) => { box(page, 'mmUsers_select').checked = true; box(page, 'mmUsers_select').dispatchEvent(new page.window.Event('change', { bubbles: true })); };
const userBoxes = ({ document }) => [...document.querySelectorAll('.je-mm-user-cb')];
const usersShown = (page) => ({ select: box(page, 'mmUsers_select').checked, open: box(page, 'je-mm-user-list').style.display !== 'none', ticked: userBoxes(page).filter((user) => user.checked).length });
const NOBODY_YET = { select: true, open: true, ticked: 0 };
/** Whom the server is told to lock out, each time it is told to start maintenance. */
function lockedOut(page) {
    const told = [];
    const { ajax } = page.window.ApiClient;
    page.window.ApiClient.ajax = (o) => { if (/MaintenanceMode\/Enable/.test(o.url)) told.push(JSON.parse(o.data).affectedUserIds); return ajax(o); };
    return told;
}

for (const [how, away, back, kept] of RETURNS) {
    test(`maintenance for selected users with nobody ticked yet is not maintenance for everybody on coming back: ${how}`, async (t) => {
        const page = await (kept ? openKept : open)(t, EVERYBODY);
        page.answer = true;
        const locked = lockedOut(page);
        selectUsers(page);
        await click(page, box(page, 'je-mm-deselect-all'));
        assert.equal(flip(page, 'maintenanceModeEnabled'), true);
        await saved(page);
        for (const time of ['once', 'twice']) {
            away(page);
            await page.settle();
            await back(page);
            assert.deepEqual(usersShown(page), NOBODY_YET, time);
            await told(page, /No users are ticked for Maintenance Mode/);
        }
        await click(page, box(page, 'jeApplyBtn'));
        assert.deepEqual([locked, page.asked, page.server.config.MaintenanceModeEnabled], [[], [], false], 'nobody is locked out');

        userBoxes(page)[0].click();
        await click(page, box(page, 'jeApplyBtn'));
        assert.deepEqual(locked, [[serverLists.userId]], 'only who was ticked is locked out');
        assert.equal(page.server.config.MaintenanceModeAffectedUsers, JSON.stringify([serverLists.userId]));
    });

    test(`maintenance for selected users whose list did not load is not maintenance for everybody on coming back: ${how}`, async (t) => {
        let down = true;
        const page = await open(t, EVERYBODY, { respond: (url) => (url.endsWith('/MaintenanceMode/Users') && down ? Promise.reject(new Error('down')) : undefined) });
        page.answer = true;
        const locked = lockedOut(page);
        selectUsers(page);
        flip(page, 'maintenanceModeEnabled');
        await saved(page);
        away(page);
        await page.settle();
        await back(page);
        assert.deepEqual(usersShown(page), NOBODY_YET);
        await click(page, box(page, 'jeApplyBtn'));
        assert.deepEqual([locked, page.server.config.MaintenanceModeEnabled], [[], false], 'nobody is locked out');
        down = false;
        away(page);
        await page.settle();
        await back(page);
        await until('the list is there', () => userBoxes(page).length === 1);
        assert.deepEqual(usersShown(page), NOBODY_YET);
    });
}

test('users unticked for maintenance mode stay unticked on coming back, and Discard ticks the stored ones', async (t) => {
    const page = await open(t);
    assert.equal(usersShown(page).ticked, 1);
    await click(page, box(page, 'je-mm-deselect-all'));
    goHome(page);
    await page.settle();
    await openCopy(page.window);
    await saved(page);
    assert.deepEqual(usersShown(page), NOBODY_YET);
    await click(page, box(page, 'jeDiscardBtn'));
    await saved(page);
    assert.equal(usersShown(page).ticked, 1);
    assert.equal(isHeld(page), false);
});

test('All users for maintenance mode, chosen before the list of users has arrived, still waits for Apply once it is there', async (t) => {
    let arrive;
    const list = new Promise((resolve) => { arrive = resolve; });
    const page = await open(t, filled, { respond: (url) => (url.endsWith('/MaintenanceMode/Users') ? list : undefined) });
    page.answer = true;
    box(page, 'mmUsers_all').click();
    arrive([{ Id: serverLists.userId, Username: 'Pat' }]);
    await until('the list is there', () => userBoxes(page).length === 1);
    await click(page, box(page, 'jeApplyBtn'));
    assert.equal(page.server.config.MaintenanceModeAffectedUsers, 'all');
});
