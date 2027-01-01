import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../../helpers/harness.mjs';
import { liveFixture } from '../../helpers/live.mjs';
import { spoilerState as state } from '../../helpers/spoiler-state.mjs';
import { tabsOfOneBrowser } from '../../helpers/tabs.mjs';

// Spoiler Guard on an open page (docs/rewrite/live.md): its switch, its rules, the list as another device changed it, and
// another user. Jellyfin's own cards are the loader's (bootstrap-kept-answers.test.mjs).

const ENTRIES = ['ids', 'state', 'image-refresh', 'snooze', 'dialog', 'identity', 'styles', 'settings-tab', 'seerr-toggle', 'detail-button', 'watched-refresh', 'index'];
const settle = () => new Promise(resolve => { setTimeout(resolve, 20); });
const image = (id, tag = '') => `<img src="/Items/${id}/Images/Primary${tag && `?tag=${tag}`}">`;

/** An open page of `item`, with the pictures of others. `server` is what it says now. */
async function open(t, { on = true, series = [], item = { Id: 'aa', Type: 'Series' }, html = '', apiClient = {}, fetch, globals } = {}) {
    const fixture = liveFixture(), asked = [], tags = [], server = { state: state({ Series: Object.fromEntries(series.map(id => [id, {}])) }) };
    const h = createHarness({
        apiClient, ...(fetch && { fetch }), globals,
        url: `http://jellyfin.test/web/index.html#/details?id=${item.Id}`,
        html: `<div id="itemDetailPage"><div class="nameContainer"><h1>Title</h1></div><div class="detailButtons"><button class="btnMoreCommands"></button></div></div>${html}`,
        JE: {
            pluginConfig: { SpoilerBlurEnabled: on }, live: fixture.live, tagPipeline: { invalidateServerCache() { tags.push(true); } }, helpers: { getItemCached: async () => item }, t: key => key, icon: () => '', IconName: {}, toast() {},
            core: { api: { async plugin(path, options) { asked.push(`${options?.method ?? 'GET'} ${path}`); return server.answer?.(path) ?? (path === '/spoiler-blur/series' ? server.state : {}); }, manager: { clearCacheMatching() {} } }, ui: { injectCss(id) { const style = h.document.createElement('style'); style.id = id; h.document.head.append(style); } } }
        }
    });
    t.after(() => h.close());
    for (const entry of ['navigation', 'session', 'lifecycle']) h.load(`core/${entry}.js`);
    for (const entry of ENTRIES) h.load(`enhanced/spoilerguard/${entry}.js`);
    await settle();
    h.JE.initialized = true;
    let told = 0;
    h.window.addEventListener('je:spoiler-state-changed', () => { told++; });
    return Object.assign(h, {
        ...fixture, server, asked, tags, guard: h.JE.spoilerBlur, told: () => told,
        button: () => h.document.querySelector('.je-spoiler-blur-btn'),
        busted: () => [...h.document.querySelectorAll('img')].filter(img => img.src.includes('_sbcb=')).map(img => /Items\/(\w+)/.exec(img.src)[1]),
        async admin(values) { Object.assign(h.JE.pluginConfig, values); fixture.change({ config: Object.keys(values) }); await settle(); },
        async elsewhere(next, rest) { server.state = state(next); fixture.change({ documents: ['spoilerGuard'], stored: { spoilerGuard: server.state }, answers: true, ...rest }); await settle(); }
    });
}

test('on, off and on again: the button, the guard and what it set up come and go with the switch', async t => {
    const h = await open(t, { on: false, series: ['aa'] }), native = h.window.fetch;
    assert.deepEqual(h.asked, [], 'off: nothing is read');
    let told = 0;
    h.window.addEventListener('je:spoiler-state-changed', () => { told++; });
    for (const round of [1, 2]) {
        told = 0;
        await h.admin({ SpoilerBlurEnabled: true });
        assert.equal(told, 1, 'whoever keeps an answer from before hears of it');
        assert.equal(h.guard.isEnabledFor('aa'), true);
        assert.equal(h.button()?.getAttribute('aria-pressed'), 'true');
        assert.equal(h.document.querySelectorAll('#je-spoiler-guard-styles').length, 1);
        assert.notEqual(h.window.fetch, native);
        assert.equal(h.redrawn.length, round * 2 - 1, 'the open page is a guarded title');

        await h.admin({ SpoilerBlurEnabled: false });
        assert.equal(h.guard.hasAnyState(), false);
        assert.equal(h.guard.isLoadOk(), true, 'known, so nobody waits for it');
        assert.equal(h.button(), null);
        assert.equal(h.document.querySelector('#je-spoiler-guard-styles'), null);
        assert.equal(h.window.fetch, native);
        assert.equal(h.redrawn.length, round * 2);
    }
});

test('the tags on the cards are read again when the switch changes what the server strips from them, and only then', async t => {
    const h = await open(t, { series: ['aa'] });
    assert.equal(h.tags.length, 0, 'at the start of a page the server knew of the guard');
    await h.admin({ SpoilerBlurEnabled: false });
    assert.equal(h.tags.length, 1);
    await h.admin({ SpoilerBlurEnabled: true });
    assert.equal(h.tags.length, 2);
    await h.admin({ SpoilerStripCast: false });
    assert.equal(h.tags.length, 2);

    const none = await open(t);
    await none.admin({ SpoilerBlurEnabled: false });
    await none.admin({ SpoilerBlurEnabled: true });
    assert.equal(none.tags.length, 0, 'nothing is guarded');
});

test('a rule of the guard draws the open page of a guarded title again, and leaves every other page alone', async t => {
    for (const [item, series, times] of [[{ Id: 'aa', Type: 'Series' }, ['aa'], 1], [{ Id: 'e1', Type: 'Episode', SeriesId: 'aa' }, ['aa'], 1], [{ Id: 'zz', Type: 'Series' }, ['aa'], 0], [{ Id: 'aa', Type: 'Series' }, [], 0]]) {
        const h = await open(t, { item, series, html: image('d1', 'sb-1-x') + image('d2', 'x') });
        await h.admin({ SpoilerStripOverview: false });
        assert.equal(h.redrawn.length, times, JSON.stringify([item, series]));
        assert.equal(h.told(), series.length, 'readers of guarded answers ask again');
        assert.deepEqual(h.busted(), series.length ? ['d1'] : [], 'only pictures made for the guard');
        h.change({ config: ['SpoilerAutoEnableMovies'] });
        h.change({ answers: true });
        await settle();
        assert.equal(h.redrawn.length, times * 2, 'a rule only the server knows counts, one for later titles does not');
    }
});

test('what pages showed before is not shown after a press on a guard until the server has said what counts, and is when only its own list was taken over', async t => {
    const h = await open(t, { series: ['aa'] }), of = h.live.kept.owner;
    await h.elsewhere({ Series: { bb: {} } });
    await h.admin({ SpoilerBlurEnabled: false }); await h.admin({ SpoilerBlurEnabled: true });
    assert.equal(h.live.kept.owner, of, 'the loader knew of it first');
    let owner;
    h.window.addEventListener('je:spoiler-state-changed', () => { owner ??= h.live.kept.owner; });
    h.button().click(); await settle();
    assert.equal(owner, '', 'whoever hears of the change finds nothing of before');
});

test('a guard switched on another device is known at once, and only the page and the pictures concerned change', async t => {
    const h = await open(t, { html: image('aa', 'x') + image('bb', 'x') });
    h.server.state = state({ Series: { aa: {} } });
    h.change({ documents: ['spoilerGuard'], stored: { spoilerGuard: h.server.state }, answers: true });
    assert.equal(h.guard.isEnabledFor('aa'), true, 'in the same task: nothing is painted in between');
    assert.equal(h.redrawn.length, 1);
    assert.deepEqual(h.busted(), ['aa']);
    assert.deepEqual(h.asked, ['GET /spoiler-blur/series'], 'the list came with the message');

    await h.elsewhere({ Series: { aa: {} } });
    assert.equal(h.redrawn.length, 1, 'the same list again is no change');
    await h.elsewhere({});
    assert.equal(h.guard.isEnabledFor('aa'), false);
    assert.equal(h.redrawn.length, 2);
});

test('the own change draws the page once it is saved, without a reload, and not again when the server tells of it', async t => {
    const h = await open(t, { html: image('aa', 'x') });
    await h.guard.enableForSeries('aa');
    await settle();
    assert.equal(h.waited.length, 1, 'an older answer does not take it back');
    assert.equal(h.redrawn.length, 1);
    await h.elsewhere({ Series: { aa: {} } });
    assert.equal(h.redrawn.length, 1);

    h.server.answer = () => ({ prefs: { HideRatings: false } });
    await h.guard.setUserPrefs({ HideRatings: false });
    await settle();
    assert.equal(h.redrawn.length, 2, 'what the user wants to see of guarded titles');
    h.server.answer = () => ({ prefs: { HideRatings: false, SkipDisableConfirm: true } });
    await h.guard.setUserPrefs({ HideRatings: false, SkipDisableConfirm: true });
    await settle();
    assert.equal(h.redrawn.length, 2, 'whether they are asked first shows nowhere');
});

test('the page of a film follows the guard of a collection that holds it', async t => {
    const h = await open(t, { item: { Id: 'f1', Type: 'Movie' } });
    h.server.answer = path => (path.endsWith('/in-scope') ? { inScope: true } : undefined);
    await h.elsewhere({ Collections: { cc: {} } });
    assert.equal(h.redrawn.length, 1);
    await h.admin({ SpoilerStripOverview: false });
    assert.equal(h.redrawn.length, 2, 'the server says the film is in it');
});

/** Details pages as Jellyfin keeps them: the open one, and one that Back brings again. Each names what it shows. */
function withPages(h, open, kept) {
    const page = ids => ids.map(([id, type]) => (type === 'button' ? `<button class="btnPlaystate" data-id="${id}" data-type="Movie"></button>` : `<a data-id="${id}"></a>`)).join('');
    const view = h.document.querySelector('#itemDetailPage'), away = Object.assign(h.document.createElement('div'), { id: 'itemDetailPage', className: 'hide' });
    view.insertAdjacentHTML('beforeend', page(open));
    away.innerHTML = page(kept);
    h.document.body.append(away);
    return () => h.redrawn.splice(0).map(picks => [view, away].map(each => picks(each)));
}

/** Jellyfin's message about watched titles, said to whoever listens: `[id, played]` each. */
function listener() {
    const heard = { types: [], started: 0, stopped: 0 };
    let tell = null;
    heard.client = { subscribe(types, callback) { heard.types.push(...types); heard.started++; tell = callback; return () => { heard.stopped++; if (tell === callback) tell = null; }; } };
    heard.say = (...list) => tell?.({ Data: { UserId: 'user-a', UserDataList: list.map(([ItemId, Played]) => ({ ItemId, Played })) } });
    return heard;
}

test('a guarded episode that is watched, or not any more, is drawn again: marked here, played to its end or marked elsewhere', async t => {
    const messages = listener(), { say } = messages;
    const h = await open(t, { series: ['aa'], item: { Id: 'e1', Type: 'Episode', SeriesId: 'aa' }, apiClient: messages.client, fetch: async () => new Response('{}') });
    assert.deepEqual(messages.types, ['UserDataChanged']);
    const drawn = withPages(h, [['aa'], ['season'], ['e1']], [['aa'], ['e2']]);
    let forgotten = 0;
    h.window.addEventListener('je:spoiler-watched-changed', () => { forgotten++; });
    const mark = async (id, method) => { await h.window.fetch(`/UserPlayedItems/${id}?userId=user-a`, { method }); await settle(); };

    await mark('e1', 'POST');
    assert.deepEqual(drawn(), [[true, false]], 'marked on its page');
    assert.equal(forgotten, 1, 'what was kept of the title is asked for anew');
    say(['e1', true], ['season', false]);
    assert.deepEqual(drawn(), [], 'the server tells of that press once more, and of the season that is as it was');
    await mark('e1', 'DELETE');
    assert.deepEqual(drawn(), [[true, false]], 'taken back');
    await mark('e1', 'DELETE');
    assert.deepEqual(drawn(), [[true, false]], 'a press counts, whatever was said before: this page may not have heard all of it');

    say(['E2', true]);
    assert.deepEqual(drawn(), [[false, true]], 'watched to its end: the page that Back brings again');
    say(['e2', true]);
    assert.deepEqual(drawn(), [], 'made a favourite');
    say(['e2', false]);
    assert.deepEqual(drawn(), [[false, true]]);

    say(['e9', true]);
    assert.deepEqual(drawn(), [], 'on none of these pages');
    await h.admin({ SpoilerBlurEnabled: false });
    assert.equal(messages.stopped, 1, 'the guard is off: nothing is listened to');
});

test('an episode that was watched before this page was loaded is hidden again when it is unmarked on another device', async t => {
    const { client, say } = listener();
    const h = await open(t, { series: ['aa'], item: { Id: 'e1', Type: 'Episode', SeriesId: 'aa' }, apiClient: client });
    const drawn = withPages(h, [['aa'], ['e1']], []);
    say(['e7', true], ['season', false]); // Another episode: the season is named in every message.
    assert.deepEqual(drawn(), []);
    say(['e1', false], ['season', false]);
    assert.deepEqual(drawn(), [[true, false]]);
});

test('a press whose message went to another tab is no answer to a later one', async t => {
    const { client, say } = listener();
    const h = await open(t, { series: ['aa'], item: { Id: 'e1', Type: 'Episode', SeriesId: 'aa' }, apiClient: client, fetch: async () => new Response('{}') });
    const drawn = withPages(h, [['aa'], ['e1']], [['aa'], ['f5']]), later = h.window.setTimeout;
    h.window.setTimeout = (callback, ms) => later(callback, ms / 50);
    await h.window.fetch('/UserPlayedItems/e1?userId=user-a', { method: 'POST' });
    await new Promise(resolve => { later(resolve, 80); });
    assert.deepEqual(drawn(), [[true, false]]);
    say(['e1', false], ['s1', false], ['f5', false], ['s2', false]); // The whole show, on another device.
    assert.deepEqual(drawn(), [[true, true]], 'the page of an episode this one had heard nothing of, too');
});

test('Jellyfin tells one tab of a browser that a title was watched elsewhere: the others hear it from that one', async t => {
    const told = listener(), BroadcastChannel = tabsOfOneBrowser();
    const tab = async (client, user = 'user-a') => {
        const h = await open(t, { series: ['aa'], item: { Id: 'e1', Type: 'Episode', SeriesId: 'aa' }, apiClient: { ...client, getCurrentUserId: () => user }, globals: { BroadcastChannel } });
        return { h, drawn: withPages(h, [['aa'], ['e1']], []) };
    };
    const first = await tab(told.client), second = await tab(listener().client), another = await tab(listener().client, 'user-b');
    told.say(['e1', true], ['season', false]);
    assert.deepEqual([first, second, another].map(({ drawn }) => drawn().length), [1, 1, 0], 'both tabs of this user, once, and nobody else\'s');
    told.say(['e1', true]);
    assert.deepEqual([first, second].map(({ drawn }) => drawn().length), [0, 0], 'as watched as before');
    for (const { h } of [first, second, another]) await h.admin({ SpoilerBlurEnabled: false });
    assert.equal(BroadcastChannel.open, 0, 'the guard is off: nobody listens');
});

test('closing the player draws the page of a guarded episode again, also where no message comes, and once', async t => {
    const { client, say } = listener();
    const h = await open(t, { series: ['aa'], item: { Id: 'e1', Type: 'Episode', SeriesId: 'aa' }, apiClient: client, fetch: async () => new Response(null, { status: 204 }) });
    const drawn = withPages(h, [['aa'], ['e1']], [['bb'], ['f1']]), later = h.window.setTimeout;
    h.window.setTimeout = (callback, ms) => later(callback, ms / 50);
    const stop = async (id, body = JSON.stringify({ ItemId: id, PositionTicks: 1 })) => {
        const told = h.window.fetch('/Sessions/Playing/Stopped', { method: 'POST', body });
        h.window.history.pushState({}, '', `#/details?id=aa&stopped=${id}`); // The player closes before the server has answered.
        await told;
    };
    const pause = () => new Promise(resolve => { later(resolve, 80); });

    await stop('e1');
    await pause();
    assert.deepEqual(drawn(), [[true, false]], 'no message: a proxy without WebSocket, or another tab was told');
    await stop('E1');
    say(['e1', true], ['season', false]);
    assert.deepEqual(drawn(), [[true, false]], 'the message says it');
    await pause();
    assert.deepEqual(drawn(), [], 'and it is not drawn twice');
    await stop('e1');
    say(['e1', true]);
    await pause();
    assert.deepEqual(drawn(), [], 'closed again, as watched as before');
    await stop('f1');
    await stop('', 'not a report');
    await pause();
    assert.deepEqual(drawn(), [], 'nothing guarded was played');
});

test('signing in to another server listens there', async t => {
    const first = listener(), second = listener();
    const h = await open(t, { series: ['aa'], item: { Id: 'e1', Type: 'Episode', SeriesId: 'aa' }, apiClient: first.client });
    const drawn = withPages(h, [['aa'], ['e1']], []);
    await h.elsewhere({ Series: { aa: {} } }, { user: true });
    assert.deepEqual([first.started, first.stopped], [1, 0], 'another user of the same server: the same client');
    h.window.ApiClient = Object.assign(Object.create(h.window.ApiClient), second.client);
    await h.elsewhere({ Series: { aa: {} } }, { user: true });
    assert.deepEqual([first.stopped, second.started], [1, 1]);
    h.redrawn.length = 0;
    second.say(['e1', true]);
    assert.deepEqual(drawn(), [[true, false]]);
});

test('a page that is told of a watched title without a guard stays as it is; a film may be guarded by its collection', async t => {
    let say, inScope = false;
    const h = await open(t, { series: ['aa'], item: { Id: 'f1', Type: 'Movie' }, apiClient: { subscribe(_types, callback) { say = id => { callback({ Data: { UserDataList: [{ ItemId: id, Played: true }] } }); return settle(); }; } } });
    const drawn = withPages(h, [['f1', 'button'], ['f2']], [['bb'], ['e1']]);
    h.server.answer = path => (path.endsWith('/in-scope') ? { inScope } : undefined);
    await say('f1');
    await say('e1');
    assert.deepEqual(drawn(), []);
    assert.ok(!h.asked.some(path => path.includes('in-scope')), 'no collection is guarded: nobody is asked');

    const other = await open(t, { item: { Id: 'f1', Type: 'Movie' }, apiClient: { subscribe(_types, callback) { say = id => { callback({ Data: { UserDataList: [{ ItemId: id, Played: true }] } }); return settle(); }; } } });
    const drawnThere = withPages(other, [['f1', 'button'], ['f2']], []);
    other.server.answer = path => (path.endsWith('/in-scope') ? { inScope: path.includes('/f1/') } : undefined);
    await other.elsewhere({ Collections: { cc: {} } });
    other.redrawn.length = 0;
    await say('f2');
    assert.deepEqual(drawnThere(), [], 'a card of another film');
    await say('f1');
    assert.deepEqual(drawnThere(), [[true, false]]);
});

test('another user: their list, and nothing of the one before', async t => {
    const h = await open(t, { series: ['aa'] });
    h.window.ApiClient.setAuthenticationInfo?.('token', 'bob');
    await h.elsewhere({ Series: { bb: {} } }, { user: true });
    assert.equal(h.guard.isEnabledFor('aa'), false);
    assert.equal(h.guard.isEnabledFor('bb'), true);
});

test("another language: the open page's button says it, on the element that is there", async t => {
    const h = await open(t, { on: false, series: ['aa'] });
    await h.admin({ SpoilerBlurEnabled: true });
    const button = h.button(), icon = button.querySelector('.detailButton-icon');
    assert.equal(button.title, 'spoiler_blur_button_on');
    button.focus();
    h.JE.t = key => `de ${key}`;
    h.change({ words: true });
    assert.equal(h.button(), button);
    assert.equal(button.title, 'de spoiler_blur_button_on');
    assert.equal(button.getAttribute('aria-label'), 'de spoiler_blur_button_on');
    assert.equal(button.getAttribute('aria-pressed'), 'true');
    assert.equal(button.querySelector('.detailButton-icon'), icon, 'nothing in it is made again');
    assert.equal(h.document.activeElement, button);
});

test('a seek preview a browser kept from before its title was guarded is not shown: the address of the sheet names what is guarded, and is as Jellyfin has it while nothing is', async t => {
    // As jellyfin-apiclient has it; the player asks for a sheet by these two arguments.
    const getUrl = (name, params) => `http://jellyfin.test/${name}?${new URLSearchParams(params)}`;
    const h = await open(t, { apiClient: { getUrl } }), sheet = 'Videos/f1/Trickplay/320/0.jpg', about = { ApiKey: 'k', MediaSourceId: 'f1' };
    const address = () => h.window.ApiClient.getUrl(sheet, about), plain = getUrl(sheet, about);
    assert.equal(address(), plain, 'nothing is guarded: the copies a browser has stay good');

    await h.elsewhere({ Movies: { f1: {} } });
    const guarded = address(), asked = new URL(guarded);
    assert.notEqual(guarded, plain, 'guarded on another device');
    assert.equal(asked.pathname, `/${sheet}`);
    for (const [key, value] of Object.entries(about)) assert.equal(asked.searchParams.get(key), value);
    assert.equal(address(), guarded, 'the pointer moves on: the same sheet');
    assert.equal(h.window.ApiClient.getUrl('Items/f1/Images/Primary', { tag: 'x' }), getUrl('Items/f1/Images/Primary', { tag: 'x' }), 'every other address is left alone');

    await h.elsewhere({ Movies: { f2: {} } });
    const other = address();
    assert.ok(other !== plain && other !== guarded, 'let through while another title is guarded');
    await h.guard.enableForMovie('f1');
    assert.ok(![plain, guarded, other].includes(address()), 'guarded here, beside the other');
    await h.elsewhere({ Movies: { f1: {}, f2: {} } });
    const both = address();
    await h.elsewhere({ Movies: { f2: {}, f1: {} } });
    assert.equal(address(), both, 'the same titles, whatever their order');
    await h.elsewhere({ Series: { f1: {} } });
    assert.ok(![plain, guarded, both].includes(address()));

    await h.elsewhere({});
    assert.equal(address(), plain, 'nothing is guarded any more');
    await h.elsewhere({ Movies: { f1: {} } });
    await h.admin({ SpoilerBlurEnabled: false });
    assert.equal(address(), plain, 'the guard is off for the server');
});

test('the name of what is guarded is worked out once for each list, not with every movement along the time line', async t => {
    const getUrl = (name, params) => `http://jellyfin.test/${name}?${new URLSearchParams(params)}`, { imul } = Math;
    const h = await open(t, { series: ['aa'], apiClient: { getUrl } }), address = () => h.window.ApiClient.getUrl('Videos/f1/Trickplay/320/0.jpg', {}), first = address();
    let steps = 0;
    h.window.Math.imul = (a, b) => { steps++; return imul(a, b); };
    for (let moved = 0; moved < 3; moved++) assert.equal(address(), first);
    assert.equal(steps, 0);
    for (const kind of ['Series', 'Movie', 'Collection']) {
        await h.guard[`enableFor${kind}`]('bb'); assert.notEqual(address(), first, kind);
        await h.guard[`disableFor${kind}`]('bb'); assert.equal(address(), first, kind);
    }
    assert.ok(steps);
});

test('a seek preview is not taken from a copy while the list of what is guarded cannot be read, and signing in to another server marks its addresses too', async t => {
    const getUrl = (name, params) => `http://jellyfin.test/${name}?${new URLSearchParams(params)}`, sheet = 'Videos/f1/Trickplay/320/0.jpg';
    const h = await open(t, { apiClient: { getUrl } }), plain = getUrl(sheet, {}), address = () => h.window.ApiClient.getUrl(sheet, {});
    h.expectConsoleError(/state load failed/);
    h.server.answer = () => { throw new Error('no answer'); };
    h.change({ documents: ['spoilerGuard'], stored: {}, answers: true });
    await settle();
    assert.equal(h.guard.isLoadOk(), false);
    assert.notEqual(address(), plain);

    h.server.answer = undefined;
    h.window.ApiClient = { ...h.window.ApiClient, getUrl };
    await h.elsewhere({ Movies: { f1: {} } }, { user: true });
    assert.notEqual(address(), plain);
});

test('the switches of the open settings follow what another tab stores, but not under a press that is not stored yet', async t => {
    const h = await open(t, { series: ['aa'] }), panel = h.document.createElement('div'), prefs = { HideRatings: false, HideCast: null, SkipDisableConfirm: true };
    const ctx = { presetBoxBackground: 'black', toggleAccentColor: 'white', help: panel, resetAutoCloseTimer() {}, onClose() {} };
    h.document.body.append(panel);
    panel.innerHTML = h.guard.buildSettingsHtml(ctx);
    h.guard.wireSettings(ctx);
    await settle();
    const shown = () => ['HideRatings', 'HideCast', 'SkipDisableConfirm'].map(name => panel.querySelector(`[data-pref="${name}"]`).checked);
    const elsewhere = changes => h.elsewhere({ Series: { aa: {} }, Prefs: Object.assign(prefs, changes) });
    await elsewhere({});
    assert.deepEqual(shown(), [false, true, true]);
    await elsewhere({ HideRatings: null, SkipDisableConfirm: false });
    assert.deepEqual(shown(), [true, true, false]);

    let stored;
    h.server.answer = path => (path.includes('prefs') ? new Promise(resolve => { stored = () => { prefs.HideCast = false; resolve({}); }; }) : undefined);
    panel.querySelector('[data-pref="HideCast"]').click();
    await settle();
    await elsewhere({ HideRatings: false });
    assert.deepEqual(shown(), [false, false, false]);
    stored();
    await settle();
    await elsewhere({ HideCast: null });
    assert.deepEqual(shown(), [false, true, false]);
});

test('pausing one account hides its guard button and resuming restores the same list', async t => {
    const h = await open(t, { series: ['aa'] });
    const Series = { aa: {} };
    await h.elsewhere({ Series, Prefs: { Enabled: false } });
    assert.equal(h.guard.hasAnyState(), false);
    assert.equal(h.button(), null);
    await h.elsewhere({ Series, Prefs: { Enabled: null } });
    assert.equal(h.guard.isEnabledFor('aa'), true);
    assert.equal(h.button()?.getAttribute('aria-pressed'), 'true');
});

test('pausing and resuming in the same tab changes the list and the button this tab holds before the save answers', async t => {
    const h = await open(t, { series: ['aa'] });
    const Series = { aa: {} };
    // A button on the page to start from.
    await h.elsewhere({ Series, Prefs: { Enabled: false } });
    await h.elsewhere({ Series, Prefs: { Enabled: null } });
    assert.equal(h.button()?.getAttribute('aria-pressed'), 'true');
    h.server.state = state({ Series, Prefs: { Enabled: false } });
    await h.guard.setUserPrefs({ Enabled: false });
    assert.equal(h.guard.isEnabledFor('aa'), false, 'paused, without waiting for another update');
    assert.equal(h.button(), null, 'the button goes with it');
    h.server.state = state({ Series, Prefs: { Enabled: null } });
    await h.guard.setUserPrefs({ Enabled: null });
    assert.equal(h.guard.isEnabledFor('aa'), true, 'resumed, the saved list is back');
    await settle(); // the button is added once the item of the page is read
    assert.equal(h.button()?.getAttribute('aria-pressed'), 'true', 'and so does the button');
});
