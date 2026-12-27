// Several copies of the settings page in one document: only the one shown keeps its content, and each works when it is
// shown again (client/src/admin/config/startup.ts, page/boot.ts).
// je-test: own-process
// (It draws more than fifty pages, 1.1 GB until V8 collects them: too much on top of what other files left in a process.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootConfigPage } from '../../helpers/config-page.mjs';
import { filled } from '../../helpers/config-page-filled.mjs';
import { flip, saved, click, holdReads, typeInto, until } from '../../helpers/config-page-autosave.mjs';
import { openCopy, showCopy } from '../../helpers/config-page-copies.mjs';
import { advance } from '../../helpers/runtime/clock.mjs';

const live = ({ document }) => document.getElementById('JellyfinEnhancedPage');

/** Page A opened, then B; the lists of `page` are those of whichever copy is live. */
async function twoCopies(t, options) {
    const page = await bootConfigPage(t, filled, options);
    const first = live(page);
    const second = await openCopy(page.window);
    assert.equal(live(page), second);
    return { page, first, second };
}

test('an earlier copy of the page saves what is changed on it once it is shown again', async (t) => {
    const { page, first, second } = await twoCopies(t);
    const on = flip(page, 'showFileSizes');
    await saved(page);
    assert.deepEqual(page.patches.map((p) => p.Changes), [{ ShowFileSizes: on }], 'the newer copy saves');

    await showCopy(page.window, first);
    assert.equal(live(page), first);
    assert.equal(page.document.getElementById('showFileSizes').checked, on, 'it shows what is stored now');
    flip(page, 'showAudioLanguages');
    await saved(page);
    assert.equal(page.server.config.ShowAudioLanguages, !filled.ShowAudioLanguages);
    assert.equal(page.patches.length, 2, 'one save for one change');
    await click(page, page.document.getElementById('jeUndoBtn'));
    assert.equal(page.server.config.ShowAudioLanguages, filled.ShowAudioLanguages);

    await showCopy(page.window, second);
    assert.equal(live(page), second);
    flip(page, 'showAudioLanguages');
    await saved(page);
    assert.equal(page.server.config.ShowAudioLanguages, !filled.ShowAudioLanguages, 'and so does the other one');
});

test('a copy shown again handles each click and each load once', async (t) => {
    const { page, first } = await twoCopies(t);
    await showCopy(page.window, first);
    let reads = 0;
    const read = page.window.ApiClient.getPluginConfiguration;
    page.window.ApiClient.getPluginConfiguration = async (...args) => { reads++; return read(...args); };
    await showCopy(page.window, first);
    assert.equal(reads, 1);
    let previews = 0;
    const send = page.window.ApiClient.ajax;
    page.window.ApiClient.ajax = async (o) => { if (/usage\/preview/.test(o.url)) previews++; return send(o); };
    await click(page, page.document.getElementById('analyticsPreviewBtn'));
    assert.equal(previews, 1);
    assert.equal(page.document.querySelectorAll('.jea-layout').length, 1);
});

test("a copy shown again keeps the room of the What's new card as it was seen last", async (t) => {
    const { page, first, second } = await twoCopies(t, { respond: (url) => (url.includes('whats-new') ? new Promise(() => {}) : undefined) });
    const room = () => { const { display, minHeight } = live(page).querySelector('[data-je-room]').style; return display || minHeight; };
    page.window.localStorage.setItem('je-whats-new-height', '583');
    await showCopy(page.window, first);
    assert.equal(room(), '583px');
    page.window.localStorage.removeItem('je-whats-new-height');
    await showCopy(page.window, second);
    assert.equal(room(), 'none');
});

test("a copy set aside before it heard what is new shows no What's New card in the newer one", async (t) => {
    const asked = [];
    const { page, second } = await twoCopies(t, { respond: (url) => (/whats-new$/.test(url) ? new Promise((resolve) => { asked.push(resolve); }) : undefined) });
    const news = () => page.document.querySelectorAll('.je-whats-new-banner, .je-new-badge').length;
    const [first, newer] = asked;
    assert.equal(asked.length, 2);
    newer({ pluginVersion: null, newSettings: {} });
    first({ pluginVersion: '12.19.0.0', newSettings: { showFileSizes: '12.19.0.0' } });
    await page.settle();
    assert.equal(live(page), second);
    assert.equal(news(), 0, 'it was dismissed before the newer copy asked');
});

test("an answer that fails late takes no room of the What's New card from the page shown again", async (t) => {
    const asked = [];
    const { page, first } = await twoCopies(t, { respond: (url) => (/whats-new$/.test(url) ? new Promise((_, reject) => { asked.push(reject); }) : undefined) });
    page.window.localStorage.setItem('je-whats-new-height', '583');
    await showCopy(page.window, first);
    asked[0](new Error('late'));
    await page.settle();
    assert.equal(first.querySelector('[data-je-room]')?.style.minHeight, '583px');
});

test('what a copy set aside hears of the plugins says nothing in the newer one', async (t) => {
    const asked = { plugins: [], tabs: [] }, wait = (list) => new Promise((resolve, reject) => { list.push({ resolve, reject }); });
    const plugins = [{ Name: 'Custom Tabs', Status: 'Active' }], tabs = { Tabs: [{ Title: 'x', ContentHtml: '<p></p>' }] };
    const { page } = await twoCopies(t, { respond: (url) => (/\/Plugins$/.test(url) ? wait(asked.plugins) : /fbacd0b6fd464a05b0a42045d6a135b0\/Configuration$/.test(url) ? wait(asked.tabs) : undefined) });
    const says = () => { const banner = page.document.getElementById('je-probe-warning'); return banner.style.display === 'none' ? '' : banner.textContent; };
    const known = () => ['je-has-customtabs', 'je-has-customtabs-compat'].map((name) => page.document.body.classList.contains(name));
    assert.equal(asked.plugins.length, 2);
    asked.plugins[1].resolve(plugins);
    await page.settle();
    asked.tabs[0].resolve(tabs);
    await page.settle();
    assert.deepEqual([says(), known()], ['', [true, true]]);
    asked.plugins[0].reject(new Error('late'));
    await page.settle();
    assert.deepEqual([says(), known()], ['', [true, true]], 'a list that could not be read');

    // The same with the question about Custom Tabs on its way.
    await showCopy(page.window, live(page));
    asked.plugins[2].resolve(plugins);
    await page.settle();
    const newest = await openCopy(page.window);
    asked.plugins[3].reject(new Error('down'));
    await page.settle();
    const warning = says();
    assert.match(warning, /Plugins endpoint/);
    asked.tabs[1].reject(new Error('late'));
    await page.settle();
    assert.equal(live(page), newest);
    assert.equal(says(), warning, 'its own warning and nothing else');
});

test('of two questions about the plugins the newest answer counts, also on one page', async (t) => {
    const asked = { plugins: [], tabs: [] }, wait = (list) => new Promise((resolve, reject) => { list.push({ resolve, reject }); });
    const plugins = [{ Name: 'Custom Tabs', Status: 'Active' }], tabs = { Tabs: [{ Title: 'x', ContentHtml: '<p></p>' }] };
    const page = await bootConfigPage(t, filled, { respond: (url) => (/\/Plugins$/.test(url) ? wait(asked.plugins) : /fbacd0b6fd464a05b0a42045d6a135b0\/Configuration$/.test(url) ? wait(asked.tabs) : undefined) });
    const state = () => [page.document.getElementById('je-probe-warning').style.display, ...['je-has-customtabs', 'je-has-customtabs-compat'].map((name) => page.document.body.classList.contains(name))];
    // Left for another page of the dashboard and back, twice.
    await showCopy(page.window, live(page));
    asked.plugins[1].resolve(plugins);
    await page.settle();
    await showCopy(page.window, live(page));
    asked.plugins[2].resolve(plugins);
    await page.settle();
    asked.tabs[1].resolve(tabs);
    await page.settle();
    assert.deepEqual(state(), ['none', true, true]);
    asked.plugins[0].reject(new Error('late'));
    asked.tabs[0].reject(new Error('late'));
    await page.settle();
    assert.deepEqual(state(), ['none', true, true]);
});

test('a copy set aside still learns whether Custom Tabs is there, for the last change it saves', async (t) => {
    const wanted = { ...filled, BookmarksEnabled: true, BookmarksUseCustomTabs: true, BookmarksAutoCreateCustomTab: false, BookmarksCustomTabJeOwned: false,
        CalendarPageEnabled: true, CalendarUseCustomTabs: true, CalendarAutoCreateCustomTab: true, CalendarCustomTabJeOwned: true };
    for (const installed of [false, true]) {
        const asked = [], written = [];
        const customTabs = /fbacd0b6fd464a05b0a42045d6a135b0\/Configuration$/;
        const page = await bootConfigPage(t, wanted, { alerts: 'shown', respond: (url) => (/\/Plugins$/.test(url) ? new Promise((resolve) => { asked.push(resolve); })
            : customTabs.test(url) ? { Tabs: structuredClone(written.at(-1) ?? []) } : undefined) });
        const { ajax } = page.window.ApiClient;
        page.window.ApiClient.ajax = async (request) => {
            if (request.type !== 'POST' || !customTabs.test(request.url)) return ajax(request);
            written.push(JSON.parse(request.data).Tabs);
            return {};
        };
        let release;
        settingsPosts(page, async (o, send) => { if (!release) await new Promise((resolve) => { release = resolve; }); return send(o); });
        flip(page, 'bookmarksAutoCreateCustomTab');
        await until('the change is posted', () => release);
        await openCopy(page.window);
        asked[0](installed ? [{ Name: 'Custom Tabs', Status: 'Active' }] : []);
        await page.settle();
        assert.equal(page.document.body.classList.contains('je-has-customtabs'), false, 'the badges are for the newer copy to show');
        release();
        await saved(page);
        assert.equal(message(page), '');
        assert.deepEqual((written[0] ?? []).map((tab) => tab.Title).toSorted(), installed ? ['Bookmarks', 'Calendar'] : []);
    }
});

/** Hold what is asked for at `addresses`: [url pattern, name] pairs. Resolves to the questions so far, by name, each with what answers it. */
const holding = (addresses) => {
    const asked = Object.fromEntries(addresses.map(([, name]) => [name, []]));
    const respond = (url) => {
        const name = addresses.find(([address]) => address.test(url))?.[1];
        return name && new Promise((resolve, reject) => { asked[name].push({ resolve, reject }); });
    };
    return { asked, respond };
};

const reclaimerr = { ...filled, ReclaimerrEnabled: true, ReclaimerrUrl: 'http://reclaimerr:8000', ReclaimerrToken: 'token', ReclaimerrUserRequests: false };
const LEAVING = { Configured: true, Maintainerr: true, Provider: 'reclaimerr', HomeRow: 'off', Items: 3, Dated: 0, LastSuccess: 1 };
/** What the live copy says about the services. */
const services = ({ document }) => ({
    cards: document.getElementById('je-service-dashboard').textContent, line: document.getElementById('maintainerrStatusLine').textContent,
    refresh: !document.getElementById('maintainerrRefreshBtn').disabled,
});

test('what a copy set aside hears late of a service leaves the Service Status of the newer one alone', async (t) => {
    const { asked, respond } = holding([[/mdblist-ratings\/account-status/, 'usage'], [/admin\/leaving-soon$/, 'leaving']]);
    const page = await bootConfigPage(t, { ...reclaimerr, MdblistRatingsEnabled: true, MdblistApiKey: 'key' }, { respond });
    const early = { usage: asked.usage.splice(0), leaving: asked.leaving.splice(0) };
    assert.ok(early.usage.length && early.leaving.length, 'the first copy asked');
    await openCopy(page.window);
    await advance(150);                                 // what a copy draws again by itself after it was filled is over
    for (const { resolve } of asked.leaving.splice(0)) resolve(LEAVING);
    for (const { resolve } of asked.usage.splice(0)) resolve({ RateLimit: 1000, RateLimitRemaining: 900 });
    await page.settle();
    const before = services(page);
    assert.match(before.cards, /900 \/ 1,000 left today/);
    assert.match(before.line, /^3 item\(s\) leaving/);
    assert.equal(before.refresh, true);
    for (const { resolve } of early.leaving) resolve({ ...LEAVING, Items: 8 });
    await page.settle();
    for (const { resolve } of early.usage) resolve({ RateLimit: 1000, RateLimitRemaining: 950 });
    await page.settle();
    assert.deepEqual(services(page), before);
});

test('an Undo answered once another copy is shown leaves the removal tool card of that copy alone', async (t) => {
    const page = await bootConfigPage(t, reclaimerr, { respond: (url) => (/admin\/leaving-soon$/.test(url) ? LEAVING : undefined) });
    flip(page, 'ReclaimerrUserRequests');
    await saved(page);
    let release;
    settingsPosts(page, async (o, send) => { await new Promise((resolve) => { release = resolve; }); return send(o); });
    page.document.getElementById('jeUndoBtn').click();
    await until('the undo is posted', () => release);
    await openCopy(page.window);
    release();
    await until('it is stored', () => page.server.config.ReclaimerrUserRequests === false);
    await page.settle();
    const { line, refresh } = services(page);
    assert.match(line, /^3 item\(s\) leaving/);
    assert.equal(refresh, true);
});

test('the users for maintenance mode a copy set aside gets late take back no tick made in the newer one', async (t) => {
    const everybody = [{ Id: 'a', Username: 'Ann' }, { Id: 'b', Username: 'Bob' }];
    for (const late of [({ resolve }) => resolve(everybody), ({ reject }) => reject(new Error('late'))]) {
        const { asked, respond } = holding([[/MaintenanceMode\/Users$/, 'users'], [/MaintenanceMode\/Status$/, 'time']]);
        const page = await bootConfigPage(t, { ...filled, MaintenanceModeAffectedUsers: JSON.stringify(['a']) }, { respond });
        const early = asked.users.splice(0), [earlyTime] = asked.time.splice(0);
        await openCopy(page.window);
        for (const { resolve } of asked.users) resolve(everybody);
        asked.time[0].resolve({ ServerLocalTime: '10:01', ServerUtcOffset: '+08:00' });
        await page.settle();
        const ticks = () => [...page.document.querySelectorAll('.je-mm-user-cb')].map((box) => [box.value, box.checked]);
        assert.deepEqual(ticks(), [['a', true], ['b', false]]);
        page.document.querySelector('.je-mm-user-cb[value="b"]').checked = true;
        early.forEach(late);
        earlyTime.resolve({ ServerLocalTime: '10:00', ServerUtcOffset: '+08:00' });
        await page.settle();
        assert.deepEqual(ticks(), [['a', true], ['b', true]]);
        assert.match(page.document.getElementById('mmServerTimeHint').textContent, /10:01/);
    }
});

test('the Radarr servers a copy set aside gets late keep the profile and folder picked in the newer one', async (t) => {
    const { asked, respond } = holding([[/jellyseerr\/radarr$/, 'servers']]);
    const details = { profiles: [{ id: 7, name: 'HD' }, { id: 9, name: 'Any' }], rootFolders: [{ path: '/movies' }, { path: '/more' }] };
    const page = await bootConfigPage(t, filled, { respond: (url) => (/jellyseerr\/radarr\/2$/.test(url) ? details : respond(url)) });
    const early = asked.servers.splice(0);
    await openCopy(page.window);
    asked.servers[0].resolve([{ id: 2, name: 'Radarr' }]);
    await page.settle();
    const [profile, folder] = ['autoMovieRequestProfile', 'autoMovieRequestRootFolder'].map((id) => page.document.getElementById(id));
    assert.deepEqual([profile.value, folder.value], ['7', '/movies']);
    profile.value = '9';
    folder.value = '/more';
    early[0].resolve([{ id: 2, name: 'Radarr' }]);
    await page.settle();
    assert.deepEqual([profile.value, folder.value], ['9', '/more']);
});

test('an image dropped after a copy set aside heard which images there are is uploaded once', async (t) => {
    const asked = [], uploads = [];
    const page = await bootConfigPage(t, filled, { prepare(window) {
        const { fetch } = window;
        window.URL.createObjectURL = () => 'blob:preview';
        window.fetch = async (url, options) => {
            if (/UploadBrandingImage$/.test(url)) uploads.push(url);
            return /BrandingStatus$/.test(url) ? new Promise((resolve) => { asked.push(() => resolve({ ok: true, json: async () => ({ 'icon-transparent.png': false }) })); }) : fetch(url, options);
        };
    } });
    await openCopy(page.window);
    assert.equal(asked.length, 2);
    for (const answer of asked.reverse()) { answer(); await page.settle(); }
    const drop = new page.window.Event('drop', { bubbles: true, cancelable: true });
    drop.dataTransfer = { files: [new page.window.File(['x'], 'logo.png', { type: 'image/png' })] };
    page.document.getElementById('iconTransparentDropZone').dispatchEvent(drop);
    await page.settle();
    assert.equal(uploads.length, 1);
});

test('the languages a copy set aside gets late do not take back the language picked in the newer one', async (t) => {
    const { asked, respond } = holding([[/JellyfinEnhanced\/locales$/, 'languages']]);
    const { page } = await twoCopies(t, { respond });
    const [first, newer] = asked.languages;
    newer.resolve(['de', 'en']);
    await page.settle();
    typeInto(page, 'DefaultLanguage', 'en');
    await saved(page);
    first.resolve(['de', 'en']);
    await page.settle();
    assert.equal(page.document.getElementById('DefaultLanguage').value, 'en');
    await saved(page);
    assert.equal(page.server.config.DefaultLanguage, 'en');
});

test('a connection test that a copy set aside started unlocks nothing in the newer one', async (t) => {
    const { asked, respond } = holding([[/\/Plugins$/, 'plugins'], [/tmdb\/validate$/, 'tests']]);
    const page = await bootConfigPage(t, { ...filled, TMDB_API_KEY: 'key' }, { respond });
    page.document.querySelector('.testTmdbBtn').click();
    await page.settle();
    await openCopy(page.window);
    asked.plugins[1].resolve([]);
    await page.settle();
    const known = () => [page.document.getElementById('autoSkipIntro').disabled, page.document.getElementById('je-optional-plugins').textContent];
    const before = known();
    assert.equal(before[0], true, 'there is no plugin for it');
    asked.tests[0].resolve({});
    await page.settle();
    assert.deepEqual(known(), before);
});

test('"Apply to existing titles" of a copy set aside asks and reports nothing in the newer one', async (t) => {
    const preview = { SeriesArmed: 1, MoviesArmed: 0, PerUser: [] };
    for (const [what, left] of [['the count', 'preview'], ['the start', 'start']]) {
        const { asked, respond } = holding([[/apply-existing\/preview/, 'preview'], [/apply-existing\/status/, 'status']]);
        asked.start = [];
        const page = await bootConfigPage(t, { ...filled, SpoilerBlurEnabled: true }, { respond });
        const send = page.window.ApiClient.ajax;
        page.window.ApiClient.ajax = async (o) => (/spoiler-blur\/apply-existing/.test(o.url) && o.type === 'POST' ? new Promise((resolve) => { asked.start.push({ resolve }); }) : send(o));
        let questions = 0;
        page.window.JEAdmin.confirm = async () => { questions++; return true; };
        page.document.getElementById('spoilerApplyExistingBtn').click();
        await until('the titles are counted', () => asked.preview.length);
        if (left === 'start') { asked.preview[0].resolve(preview); await until('the run is started', () => asked.start.length); }
        await openCopy(page.window);
        questions = 0;
        asked[left][0].resolve(left === 'start' ? { completedRuns: 3 } : preview);
        await page.settle();
        asked.status[0]?.resolve({ completedRuns: 3, state: 'Running', progress: 5 });
        await page.settle();
        assert.deepEqual([questions, page.document.getElementById('spoilerApplyExistingStatus').textContent], [0, ''], what);
    }
});

test('a copy set aside before its settings arrived does not fill the newer one', async (t) => {
    const page = await bootConfigPage(t, filled);
    const read = page.window.ApiClient.getPluginConfiguration;
    let release;
    page.window.ApiClient.getPluginConfiguration = () => new Promise((resolve) => { release = () => resolve({ ...filled, ShowFileSizes: !filled.ShowFileSizes }); });
    live(page).dispatchEvent(new page.window.Event('pageshow'));
    await page.settle();
    page.window.ApiClient.getPluginConfiguration = read;
    await openCopy(page.window);
    release();
    await page.settle();
    assert.equal(page.document.getElementById('showFileSizes').checked, filled.ShowFileSizes);
    flip(page, 'showFileSizes');
    await saved(page);
    assert.equal(page.server.config.ShowFileSizes, !filled.ShowFileSizes);
});

const settingsPosts = (page, answer) => {
    const send = page.window.ApiClient.ajax;
    page.window.ApiClient.ajax = async (o) => (/admin\/settings$/.test(o.url) ? answer(o, send) : send(o));
};
const message = ({ document }) => document.querySelector('.jea-dialog')?.textContent ?? '';

test('a change made just before another copy is shown is saved, and that copy shows it', async (t) => {
    const page = await bootConfigPage(t, filled, { alerts: 'shown' });
    // The new copy reads the settings only once the change is stored.
    settingsPosts(page, async (o, send) => { await new Promise((r) => setTimeout(r, 200)); return send(o); });
    const on = flip(page, 'showFileSizes');
    await openCopy(page.window);
    await saved(page);
    assert.deepEqual(page.patches, [{ Changes: { ShowFileSizes: on }, Expected: { ShowFileSizes: !on } }]);
    assert.equal(page.document.getElementById('showFileSizes').checked, on);
    assert.equal(message(page), '');
});

test('a copy shown right after a change does not show the settings from before it, however fast that save was', async (t) => {
    const page = await bootConfigPage(t, filled, { alerts: 'shown' });
    // The new copy is built only once the save has been answered, as when it waits for its files.
    const { fetch } = page.window;
    let build;
    page.window.fetch = async (url, options) => {
        if (String(url).includes('/cache-key')) await new Promise((resolve) => { build = resolve; });
        return fetch(url, options);
    };
    const on = flip(page, 'showFileSizes');
    await openCopy(page.window);
    await until('the change is stored', () => page.server.config.ShowFileSizes === on && build);
    await page.settle();
    build();
    await saved(page);
    assert.equal(page.document.getElementById('showFileSizes').checked, on);
    assert.equal(message(page), '');
});

test('a change whose save was still reading the settings when another copy is shown is saved once', async (t) => {
    const page = await bootConfigPage(t, filled, { alerts: 'shown' });
    const reads = holdReads(page);
    const on = flip(page, 'showFileSizes');
    typeInto(page, 'maintenanceModeMessage', 'Back at noon'); // waits for Apply: what the server holds is read first
    await reads.waiting();
    await openCopy(page.window);
    reads.end();
    await saved(page);
    assert.deepEqual(page.patches.map((p) => p.Changes), [{ ShowFileSizes: on }]);
    assert.equal(page.document.getElementById('showFileSizes').checked, on);
    assert.equal(page.document.getElementById('maintenanceModeMessage').value, 'Back at noon', 'what waits for Apply waits on');
    assert.equal(page.document.getElementById('jeHeld').hidden, false);
    assert.equal(message(page), '');
});

test('a change being posted when another copy is shown is not posted again', async (t) => {
    const page = await bootConfigPage(t, filled, { alerts: 'shown' });
    let release;
    settingsPosts(page, async (o, send) => { await new Promise((resolve) => { release = resolve; }); return send(o); });
    const on = flip(page, 'showFileSizes');
    await until('the change is posted', () => release);
    await openCopy(page.window);
    release();
    await saved(page);
    assert.deepEqual(page.patches.map((p) => p.Changes), [{ ShowFileSizes: on }]);
    assert.equal(page.document.getElementById('showFileSizes').checked, on);
    assert.equal(message(page), '');
});

test('what could not be saved when another copy is shown is named, and what waits for Apply is shown there', async (t) => {
    const page = await bootConfigPage(t, filled, { alerts: 'shown' });
    settingsPosts(page, async () => { throw { status: 503 }; });
    flip(page, 'showFileSizes');
    typeInto(page, 'maintenanceModeMessage', 'Back at noon');
    await openCopy(page.window);
    await saved(page);
    assert.match(message(page), /not saved/i);
    assert.match(message(page), /file sizes/i);
    assert.doesNotMatch(message(page), /Login Page Banner Message/);
    assert.equal(page.server.config.ShowFileSizes, filled.ShowFileSizes);
    assert.equal(page.document.getElementById('showFileSizes').checked, filled.ShowFileSizes, 'the page shows what is stored');
    assert.equal(page.document.getElementById('maintenanceModeMessage').value, 'Back at noon');
    assert.equal(page.document.getElementById('jeHeld').hidden, false);
    assert.equal(page.server.config.MaintenanceModeMessage, filled.MaintenanceModeMessage);
});

test('a change is not saved as another administrator who opens a copy', async (t) => {
    const page = await bootConfigPage(t, filled, { alerts: 'shown' });
    flip(page, 'showFileSizes');
    page.identity.userId = 'user-b';
    page.identity.token = 'token-b';
    await openCopy(page.window);
    await saved(page);
    assert.deepEqual(page.patches, []);
    assert.equal(message(page), '');
});

test('opening another copy without a change saves nothing and says nothing', async (t) => {
    const page = await bootConfigPage(t, filled, { alerts: 'shown' });
    page.document.getElementById('showFileSizes').click();
    page.document.getElementById('showFileSizes').click();
    await openCopy(page.window);
    await saved(page);
    assert.deepEqual(page.patches, []);
    assert.equal(message(page), '');
});

test('a save that outlasts the wait of the new copy is shown there once it is stored, edits kept', async (t) => {
    const page = await bootConfigPage(t, filled, { alerts: 'shown' });
    // The new copy gives up waiting at once.
    const later = page.window.setTimeout;
    page.window.setTimeout = (run, ms, ...rest) => later.call(page.window, run, ms === 5000 ? 0 : ms, ...rest);
    let release;
    settingsPosts(page, async (o, send) => { if (!release) await new Promise((resolve) => { release = resolve; }); return send(o); });
    const on = flip(page, 'showFileSizes');
    await until('the change is posted', () => release);
    await openCopy(page.window);
    await until('the new copy shows the settings', () => page.document.getElementById('showFileSizes').checked === !on);
    typeInto(page, 'maintenanceModeMessage', 'Back at noon');
    release();
    await until('the new copy shows what was stored', () => page.document.getElementById('showFileSizes').checked === on);
    assert.equal(page.document.getElementById('maintenanceModeMessage').value, 'Back at noon');
    assert.deepEqual(page.patches.map((p) => p.Changes), [{ ShowFileSizes: on }]);
    assert.equal(message(page), '');
});

test('a question still open when another copy is shown is asked there, and holds nothing else up', async (t) => {
    const page = await bootConfigPage(t, filled, { alerts: 'shown', confirms: 'shown' });
    page.server.config.ShowFileSizes = !filled.ShowFileSizes; // by another administrator
    page.server.config.DefaultLanguage = 'en';
    typeInto(page, 'DefaultLanguage', '');
    await until('the question is asked', () => /Changed elsewhere/.test(message(page)));
    const audio = flip(page, 'showAudioLanguages');
    const asked = page.document.querySelector('.jea-dialog');
    await openCopy(page.window);
    assert.equal(asked.isConnected, false, 'nobody could have answered it on the copy set aside');
    await until('it is asked again', () => /Changed elsewhere/.test(message(page)));
    live(page).querySelector('.jea-dialog [data-r="1"]').click();
    await until('both are saved', () => page.server.config.DefaultLanguage === '' && page.server.config.ShowAudioLanguages === audio);
    await until('the copy shows them', () => page.document.getElementById('DefaultLanguage').value === '');
    assert.equal(page.document.getElementById('showAudioLanguages').checked, audio);
});

test('"Apply to all users" stops when another copy is shown before the settings were saved', async (t) => {
    const page = await bootConfigPage(t, filled, { alerts: 'shown' });
    const posts = [];
    let release;
    settingsPosts(page, async (o, send) => { await new Promise((resolve) => { release = resolve; }); return send(o); });
    const send = page.window.ApiClient.ajax;
    page.window.ApiClient.ajax = async (o) => { posts.push(o.url); return send(o); };
    const on = flip(page, 'showFileSizes');
    page.document.getElementById('resetAllUserSettingsBtn').click();
    await until('the change is posted', () => release);
    await openCopy(page.window);
    release();
    await until('it says so', () => message(page));
    assert.match(message(page), /Another copy of this page was opened/);
    await saved(page);
    assert.equal(page.server.config.ShowFileSizes, on);
    assert.deepEqual(posts.filter((url) => /reset-all-users-settings/.test(url)), []);
});
