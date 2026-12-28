// je-test: with admin-cfg-4
// The entries of the Custom Tabs plugin that Jellyfin Enhanced adds and removes. That plugin's list is read and written as a whole.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bootConfigPage, shareConfigPage } from '../../helpers/config-page.mjs';
import { flip, saved, until } from '../../helpers/config-page-autosave.mjs';

const openPage = shareConfigPage();
const defaults = JSON.parse(readFileSync(new URL('../../fixtures/plugin-configuration.json', import.meta.url), 'utf8'));
const wanted = (feature, name, owned) => ({ [`${feature}Enabled`]: true, [`${name}UseCustomTabs`]: true, [`${name}AutoCreateCustomTab`]: true, [`${name}CustomTabJeOwned`]: owned });
const MINE = { Title: 'My own tab', ContentHtml: '<div>mine</div>' };
const CALENDAR = { Title: 'Calendar', ContentHtml: '<div class="jellyfinenhanced calendar"></div>' };
const CATCH_UP = { Title: 'Catch Up', ContentHtml: '<div class="jellyfinenhanced catchup"></div>' };

/** The page beside the Custom Tabs plugin, whose list another administrator changes right after this page has read it. */
async function besideAnother(t, stored, list, change) {
    const page = await openPage(t, { ...defaults, ...stored });
    const { window, document } = page;
    const plugin = { list, writes: 0 };
    const { ajax } = window.ApiClient;
    let other = change;
    window.ApiClient.ajax = async (request) => {
        if (!/\/Plugins\/fbacd0b6/.test(request.url)) return ajax(request);
        if (request.type === 'POST') { plugin.list = JSON.parse(request.data).Tabs; plugin.writes++; return {}; }
        const read = JSON.parse(JSON.stringify(plugin.list));
        other?.(page.server, plugin);
        other = null;
        return { Tabs: read };
    };
    document.body.classList.add('je-has-customtabs-compat');
    return { page, plugin, titles: () => plugin.list.map((tab) => tab.Title).sort() };
}

test('an entry another administrator adds or removes at the same moment stays as they left it', async (t) => {
    const stored = { ...wanted('CalendarPage', 'Calendar', true), ...wanted('Bookmarks', 'Bookmarks', false), BookmarksAutoCreateCustomTab: false };
    const { page, plugin, titles } = await besideAnother(t, stored, [MINE, CALENDAR], (server, plugin) => {
        Object.assign(server.config, wanted('CatchUp', 'CatchUp', true), { CalendarPageEnabled: false, CalendarCustomTabJeOwned: false });
        plugin.list = [MINE, CATCH_UP];
    });
    flip(page, 'bookmarksAutoCreateCustomTab');
    await saved(page);
    assert.deepEqual(titles(), ['Bookmarks', 'Catch Up', 'My own tab']);
    const { BookmarksCustomTabJeOwned, CatchUpCustomTabJeOwned, CalendarCustomTabJeOwned } = page.server.config;
    assert.deepEqual([BookmarksCustomTabJeOwned, CatchUpCustomTabJeOwned, CalendarCustomTabJeOwned], [true, true, false]);
    assert.equal(plugin.writes, 2);
});

test('nobody else changing it, the list is written once, and an entry the administrator made stays theirs', async (t) => {
    const { page, plugin, titles } = await besideAnother(t, { ...wanted('CalendarPage', 'Calendar', false), ...wanted('Bookmarks', 'Bookmarks', false), BookmarksAutoCreateCustomTab: false }, [MINE, CALENDAR]);
    flip(page, 'bookmarksAutoCreateCustomTab');
    await saved(page);
    assert.deepEqual(titles(), ['Bookmarks', 'Calendar', 'My own tab']);
    flip(page, 'calendarPageEnabled');
    await saved(page);
    assert.deepEqual(titles(), ['Bookmarks', 'Calendar', 'My own tab']);
    assert.equal(plugin.writes, 1);
});

test('an entry that was written is not called failed because the second look at the list did not succeed', async (t) => {
    const { page, plugin, titles } = await besideAnother(t, { ...wanted('Bookmarks', 'Bookmarks', false), BookmarksAutoCreateCustomTab: false }, [MINE]);
    const said = [];
    page.window.JEAdmin.alert = async (message) => { said.push(message); };
    const { ajax, getPluginConfiguration } = page.window.ApiClient;
    for (const lost of ['the list', 'the settings']) {
        page.window.ApiClient.ajax = async (request) => {
            if (lost === 'the list' && plugin.writes && request.type !== 'POST' && /\/Plugins\/fbacd0b6/.test(request.url)) throw { status: 503 };
            return ajax(request);
        };
        page.window.ApiClient.getPluginConfiguration = async (id) => {
            if (lost === 'the settings' && plugin.writes) throw { status: 503 };
            return getPluginConfiguration(id);
        };
        plugin.writes = 0;
        flip(page, 'bookmarksAutoCreateCustomTab');
        await saved(page);
        assert.equal(plugin.writes, 1);
        assert.deepEqual(said, [], lost);
    }
    assert.deepEqual(titles(), ['My own tab']);
});

const OURS = { Title: 'Bookmarks', ContentHtml: '<div class="sections bookmarks"></div>' };
const SCENES = { ...OURS, Title: 'Scenes' }, MARKS = { ...OURS, Title: 'Marks' };
for (const [what, list, left] of [
    ['a tab the administrator made with the same content stays, standing after ours', [MINE, OURS, SCENES], ['My own tab', 'Scenes']],
    ['a tab the administrator made with the same content stays, standing before ours', [MINE, SCENES, OURS], ['My own tab', 'Scenes']],
    ['ours goes under the title the administrator gave it', [MINE, MARKS], ['My own tab']],
    ['of two with the same content and neither with our title both stay', [MINE, SCENES, MARKS], ['Marks', 'My own tab', 'Scenes']],
]) test(`automatic creation switched off: ${what}`, async (t) => {
    const { page, plugin, titles } = await besideAnother(t, wanted('Bookmarks', 'Bookmarks', true), list);
    flip(page, 'bookmarksAutoCreateCustomTab');
    await saved(page);
    assert.deepEqual(titles(), left);
    assert.equal(plugin.writes, left.length < list.length ? 1 : 0);
    assert.equal(page.server.config.BookmarksCustomTabJeOwned, false);
});

test('ours is taken away again when it came back beside a tab with the same content, and only ours', async (t) => {
    const stored = { ...wanted('CalendarPage', 'Calendar', true), ...wanted('Bookmarks', 'Bookmarks', false), BookmarksAutoCreateCustomTab: false };
    const theirs = { ...CALENDAR, Title: 'When' };
    const { page, titles } = await besideAnother(t, stored, [CALENDAR, theirs], (server, plugin) => {
        Object.assign(server.config, { CalendarPageEnabled: false, CalendarCustomTabJeOwned: false });
        plugin.list = [theirs];
    });
    flip(page, 'bookmarksAutoCreateCustomTab');
    await saved(page);
    assert.deepEqual(titles(), ['Bookmarks', 'When']);
});

test('the Custom Tabs warning clears when the page is shown again after Custom Tabs was disabled or removed', async (t) => {
    const customTabsUrl = /\/Plugins\/fbacd0b6fd464a05b0a42045d6a135b0\/Configuration$/;
    for (const [problem, gone] of [
        [() => ({ Wrong: true }), [{ Name: 'Custom Tabs', Status: 'Disabled' }]],
        [() => Promise.reject(new Error('cannot read')), []],
    ]) {
        let plugins = [{ Name: 'Custom Tabs', Status: 'Active' }];
        const page = await bootConfigPage(t, defaults, {
            respond: (url) => (/\/Plugins$/.test(url) ? plugins : customTabsUrl.test(url) ? problem() : undefined),
        });
        const banner = page.document.getElementById('je-probe-warning');
        const msg = page.document.getElementById('je-probe-warning-msg');
        assert.notEqual(banner.style.display, 'none');
        assert.match(msg.textContent, /Custom Tabs config/);

        plugins = gone;
        page.document.getElementById('JellyfinEnhancedPage').dispatchEvent(new page.window.Event('pageshow'));
        await page.settle();
        assert.equal(page.document.body.classList.contains('je-has-customtabs'), false);
        assert.equal(banner.style.display, 'none');
        assert.equal(msg.textContent, '');
    }
});

const CUSTOM_TABS_CONFIG = /\/Plugins\/fbacd0b6fd464a05b0a42045d6a135b0\/Configuration$/;
const dialogText = ({ document }) => document.querySelector('.jea-dialog')?.textContent ?? '';
const leaveForHome = (page) => {
    const el = page.document.getElementById('JellyfinEnhancedPage');
    el.remove();
    el.dispatchEvent(new page.window.Event('viewbeforehide'));
    el.dispatchEvent(new page.window.Event('viewdestroy'));
};

/** Boot a page whose /Plugins (and optionally first Custom Tabs config) probes are controlled by the test. */
async function withControlledPlugins(t, stored, { holdCompat = false, prepare } = {}) {
    const asked = [], written = [];
    let answerCompat = null;
    const page = await bootConfigPage(t, { ...defaults, ...stored }, {
        alerts: 'shown',
        prepare,
        respond: (url) => {
            if (/\/Plugins$/.test(url)) return new Promise((resolve, reject) => { asked.push({ resolve, reject }); });
            if (CUSTOM_TABS_CONFIG.test(url)) {
                if (holdCompat && !answerCompat) return new Promise((resolve, reject) => { answerCompat = { resolve, reject }; });
                return { Tabs: structuredClone(written.at(-1) ?? []) };
            }
            return undefined;
        },
    });
    const { ajax } = page.window.ApiClient;
    page.window.ApiClient.ajax = async (request) => {
        if (request.type !== 'POST' || !CUSTOM_TABS_CONFIG.test(request.url)) return ajax(request);
        written.push(JSON.parse(request.data).Tabs);
        return {};
    };
    return { page, asked, written, compat: () => answerCompat };
}

test('a switch saved before the list of plugins arrives pays the owed sync once it lands, also when leaving for Home', async (t) => {
    const stored = { BookmarksEnabled: false, BookmarksUseCustomTabs: true, BookmarksAutoCreateCustomTab: true, BookmarksCustomTabJeOwned: false };
    for (const leave of [false, true]) {
        for (const installed of [false, true]) {
            const { page, asked, written, compat } = await withControlledPlugins(t, stored, { holdCompat: installed });

            flip(page, 'bookmarksEnabled');
            if (leave) {
                leaveForHome(page);
                await until('the switch is saved', () => page.server.config.BookmarksEnabled === true);
                await page.settle();
            } else {
                await saved(page);
                assert.match(page.document.getElementById('jeChangesText').textContent, /saved/);
                assert.equal(page.document.getElementById('jeUndoBtn').disabled, false);
            }
            assert.equal(dialogText(page), '', `leave=${leave} installed=${installed}: no alert while /Plugins is open`);

            asked[0].resolve(installed ? [{ Name: 'Custom Tabs', Status: 'Active' }] : []);
            await page.settle();
            if (installed) {
                assert.ok(compat(), `leave=${leave}: compat probe started`);
                assert.equal(dialogText(page), '', `leave=${leave}: no alert while Custom Tabs config probe is open`);
                compat().resolve({ Tabs: [] });
                await until('Custom Tabs entry written', () => page.server.config.BookmarksCustomTabJeOwned === true);
            }
            await page.settle();
            assert.equal(dialogText(page), '', `leave=${leave} installed=${installed}: no sync issue alert`);
            assert.deepEqual((written[0] ?? []).map((tab) => tab.Title), installed ? ['Bookmarks'] : []);
            assert.equal(page.server.config.BookmarksCustomTabJeOwned, installed);
        }
    }
});

test('saved is said while /Plugins hangs', async (t) => {
    let insideHold = 0;
    const stored = { BookmarksEnabled: false, BookmarksUseCustomTabs: true, BookmarksAutoCreateCustomTab: true, BookmarksCustomTabJeOwned: false };
    const { page } = await withControlledPlugins(t, stored, {
        prepare: (window) => {
            window.JellyfinEnhanced = {
                adminTags: {
                    holdSaves: async (fn) => {
                        insideHold++;
                        try { return await fn({ isCurrent: () => true, throwIfStale: () => {} }); }
                        finally { insideHold--; }
                    },
                },
            };
        },
    });

    flip(page, 'bookmarksEnabled');
    await saved(page);
    assert.equal(page.server.config.BookmarksEnabled, true);
    assert.match(page.document.getElementById('jeChangesText').textContent, /saved/);
    assert.equal(page.document.getElementById('jeUndoBtn').disabled, false);
    assert.equal(insideHold, 0, 'Media Tags saves are not held while /Plugins hangs');
    assert.equal(dialogText(page), '');

    const showSizes = flip(page, 'showFileSizes');
    await saved(page);
    assert.equal(page.server.config.ShowFileSizes, showSizes);
    assert.equal(dialogText(page), '');
});

test('two saves during the wait give one sync with the last state', async (t) => {
    const bookmarksOnly = { BookmarksEnabled: false, BookmarksUseCustomTabs: true, BookmarksAutoCreateCustomTab: true, BookmarksCustomTabJeOwned: false };
    const reverted = await withControlledPlugins(t, bookmarksOnly);
    flip(reverted.page, 'bookmarksEnabled');
    await saved(reverted.page);
    flip(reverted.page, 'bookmarksEnabled');
    await saved(reverted.page);
    reverted.asked[0].resolve([{ Name: 'Custom Tabs', Status: 'Active' }]);
    await reverted.page.settle();
    assert.deepEqual(reverted.written, [], 'a switch put back during the wait writes nothing');
    assert.equal(reverted.page.server.config.BookmarksCustomTabJeOwned, false);
    assert.equal(dialogText(reverted.page), '');

    const both = {
        ...bookmarksOnly,
        CalendarPageEnabled: false, CalendarUseCustomTabs: true, CalendarAutoCreateCustomTab: true, CalendarCustomTabJeOwned: false,
    };
    const combined = await withControlledPlugins(t, both);
    flip(combined.page, 'bookmarksEnabled');
    await saved(combined.page);
    flip(combined.page, 'calendarPageEnabled');
    await saved(combined.page);
    combined.asked[0].resolve([{ Name: 'Custom Tabs', Status: 'Active' }]);
    await until('both entries written', () => combined.page.server.config.BookmarksCustomTabJeOwned && combined.page.server.config.CalendarCustomTabJeOwned);
    await combined.page.settle();
    assert.equal(combined.written.length, 1, 'two saves during the wait produce one Custom Tabs write');
    assert.deepEqual(combined.written[0].map((tab) => tab.Title).sort(), ['Bookmarks', 'Calendar']);
    assert.equal(dialogText(combined.page), '');
});

test('/Plugins fails during the wait: one message, with the banner', async (t) => {
    const stored = {
        BookmarksEnabled: false, BookmarksUseCustomTabs: true, BookmarksAutoCreateCustomTab: true, BookmarksCustomTabJeOwned: false,
        CalendarPageEnabled: false, CalendarUseCustomTabs: true, CalendarAutoCreateCustomTab: true, CalendarCustomTabJeOwned: false,
    };
    const { page, asked, written } = await withControlledPlugins(t, stored);
    const banner = page.document.getElementById('je-probe-warning');

    flip(page, 'bookmarksEnabled');
    await saved(page);
    flip(page, 'calendarPageEnabled');
    await saved(page);
    assert.equal(dialogText(page), '');
    assert.equal(banner.style.display, 'none');

    asked[0].reject(new Error('down'));
    await until('sync issue shown', () => dialogText(page) !== '');
    await page.settle();
    assert.equal(page.document.querySelectorAll('.jea-dialog').length, 1);
    assert.match(dialogText(page), /Custom Tabs sync issue/);
    assert.match(dialogText(page), /Plugin detection did not complete/);
    assert.notEqual(banner.style.display, 'none', 'Retry banner is visible beside the message');

    page.document.querySelector('.jea-dialog [data-r="1"]').click();
    // Retry fails twice more: still no second message; the Retry banner stays.
    for (const expected of [2, 3]) {
        page.document.getElementById('je-probe-retry-btn').click();
        await until('retry asked for /Plugins', () => asked.length === expected);
        asked[expected - 1].reject(new Error('still down'));
        await page.settle();
        assert.equal(dialogText(page), '', `failed retry #${expected - 1} must not repeat the alert`);
        assert.notEqual(banner.style.display, 'none');
    }

    // Leaving and reopening the kept settings page while detection still fails shows no message either.
    const el = page.document.getElementById('JellyfinEnhancedPage');
    el.dispatchEvent(new page.window.Event('viewbeforehide'));
    el.classList.add('hide');
    el.classList.remove('hide');
    el.dispatchEvent(new page.window.Event('pageshow'));
    await until('reopened page asked for /Plugins', () => asked.length === 4);
    asked[3].reject(new Error('still down'));
    await page.settle();
    assert.equal(dialogText(page), '', 'reopening the kept page while detection fails must not repeat the alert');
    assert.notEqual(banner.style.display, 'none');

    // A third Retry succeeds: pays the owed sync with no message.
    page.document.getElementById('je-probe-retry-btn').click();
    await until('third retry asked for /Plugins', () => asked.length === 5);
    asked[4].resolve([{ Name: 'Custom Tabs', Status: 'Active' }]);
    await until('Retry pays the owed sync', () => page.server.config.BookmarksCustomTabJeOwned && page.server.config.CalendarCustomTabJeOwned);
    await page.settle();
    assert.equal(written.length, 1);
    assert.deepEqual(written[0].map((tab) => tab.Title).sort(), ['Bookmarks', 'Calendar']);
    assert.equal(banner.style.display, 'none');
    assert.equal(dialogText(page), '');
});

test('a real write failure on Retry is still shown, and a new save starts anew', async (t) => {
    const stored = { BookmarksEnabled: false, BookmarksUseCustomTabs: true, BookmarksAutoCreateCustomTab: true, BookmarksCustomTabJeOwned: false };
    const { page, asked } = await withControlledPlugins(t, stored);
    const { ajax } = page.window.ApiClient;
    page.window.ApiClient.ajax = async (request) => {
        if (request.type === 'POST' && CUSTOM_TABS_CONFIG.test(request.url)) throw { status: 503 };
        return ajax(request);
    };

    flip(page, 'bookmarksEnabled');
    await saved(page);
    asked[0].reject(new Error('down'));
    await until('initial sync issue shown', () => dialogText(page) !== '');
    page.document.querySelector('.jea-dialog [data-r="1"]').click();

    // A new save while detection is failed alerts again once.
    flip(page, 'bookmarksAutoCreateCustomTab');
    await saved(page);
    flip(page, 'bookmarksAutoCreateCustomTab');
    await saved(page);
    assert.match(dialogText(page), /Plugin detection did not complete/);
    page.document.querySelector('.jea-dialog [data-r="1"]').click();

    // Retry now finds Custom Tabs, but writing its config fails: that real problem is shown.
    page.document.getElementById('je-probe-retry-btn').click();
    await until('retry asked for /Plugins', () => asked.length === 2);
    asked[1].resolve([{ Name: 'Custom Tabs', Status: 'Active' }]);
    await until('write failure shown', () => dialogText(page) !== '');
    assert.match(dialogText(page), /Custom Tabs update failed/);
});

test('left during the wait: no message on Home', async (t) => {
    const stored = { BookmarksEnabled: false, BookmarksUseCustomTabs: true, BookmarksAutoCreateCustomTab: true, BookmarksCustomTabJeOwned: false };

    const failed = await withControlledPlugins(t, stored);
    flip(failed.page, 'bookmarksEnabled');
    leaveForHome(failed.page);
    await until('the switch is saved', () => failed.page.server.config.BookmarksEnabled === true);
    failed.asked[0].reject(new Error('down'));
    await failed.page.settle();
    assert.equal(dialogText(failed.page), '', 'no alert over Home when /Plugins fails');

    const switched = await withControlledPlugins(t, stored);
    flip(switched.page, 'bookmarksEnabled');
    leaveForHome(switched.page);
    await until('the switch is saved', () => switched.page.server.config.BookmarksEnabled === true);
    switched.page.identity.userId = 'user-b';
    switched.page.identity.token = 'token-b';
    switched.asked[0].resolve([{ Name: 'Custom Tabs', Status: 'Active' }]);
    await switched.page.settle();
    assert.deepEqual(switched.written, [], 'a changed account writes nothing');
    assert.equal(switched.page.server.config.BookmarksCustomTabJeOwned, false);
    assert.equal(dialogText(switched.page), '');

    // Earlier visit left je-has-customtabs-compat on body; Custom Tabs is then removed and admin leaves before /Plugins answers [].
    let holdNext = false, answerNext = null, compatReadsAfter = 0;
    const removed = await bootConfigPage(t, { ...defaults, ...stored }, {
        alerts: 'shown',
        respond: (url) => {
            if (/\/Plugins$/.test(url)) {
                if (!holdNext) return [{ Name: 'Custom Tabs', Status: 'Active' }];
                return new Promise((resolve) => { answerNext = resolve; });
            }
            if (CUSTOM_TABS_CONFIG.test(url)) {
                if (!holdNext) return { Tabs: [] };
                compatReadsAfter++;
                return Promise.reject(new Error('plugin removed'));
            }
            return undefined;
        },
    });
    assert.equal(removed.document.body.classList.contains('je-has-customtabs-compat'), true);
    holdNext = true;
    removed.document.getElementById('JellyfinEnhancedPage').dispatchEvent(new removed.window.Event('pageshow'));
    await removed.settle();
    flip(removed, 'bookmarksEnabled');
    leaveForHome(removed);
    await until('the switch is saved', () => removed.server.config.BookmarksEnabled === true);
    answerNext([]);
    await removed.settle();
    assert.equal(compatReadsAfter, 0, 'does not read a removed Custom Tabs plugin');
    assert.equal(dialogText(removed), '');
});
