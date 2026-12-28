import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as idle } from 'node:timers/promises';
import { liveFixture } from '../helpers/live.mjs';
import { createPluginHost, tick } from '../helpers/plugin-pages-host.mjs';
import { people } from '../helpers/on-screen.mjs';

// JE's pages shown by the Plugin Pages plugin follow their settings while they are open (docs/rewrite/live.md).
const POLL = 50, WAIT = 5000;
const facade = (calls, extra = {}) => ({ injectStyles() {}, loadSettings() {}, handleEventClick() {}, refresh: async () => {}, startPolling() {}, stopPolling() {}, _state: {},
    renderPage: () => { calls.push('drawn'); }, renderForCustomTab: (_host, again) => { calls.push(again ? 'brought up to date' : 'drawn'); }, ...extra });
const PAGES = {
    ActivityPage: ['ActivityFeedEnabled', calls => ({ activityPage: facade(calls) })],
    BookmarksPage: ['BookmarksEnabled', () => ({ userConfig: {}, bookmarks: {} })],
    CalendarPage: ['CalendarPageEnabled', calls => ({ calendarPage: facade(calls) })],
    CatchUpPage: ['CatchUpEnabled', calls => ({ catchUpPage: facade(calls) })],
    DownloadsPage: ['DownloadsPageEnabled', calls => ({ downloadsPage: facade(calls) })],
    HiddenContentPage: ['HiddenContentEnabled', calls => ({ hiddenContent: {}, hiddenContentPage: facade(calls) })],
    LeavingSoonPage: ['LeavingSoonPageEnabled', calls => ({ leavingSoonPage: facade(calls) })],
    RecommendationsPage: ['RecommendationsPageEnabled', calls => ({ recommendationsPage: facade(calls) })]
};

async function opened(t, name, { ready = true } = {}) {
    const [flag, bridge] = PAGES[name], calls = [], { live, change } = liveFixture();
    const JE = { live, pluginConfig: { [flag]: ready }, ...ready ? bridge(calls) : {} };
    const h = createPluginHost(t, { JE });
    const went = [];
    h.window.addEventListener('hashchange', () => went.push(h.window.location.hash));
    const view = await h.open(name);
    h.advance(ready ? POLL : WAIT);
    went.length = 0;
    return { h, JE, view, calls, went, flag, arrive: () => { Object.assign(JE, bridge(calls)); },
        async set(values, more = {}) { Object.assign(JE.pluginConfig, values); change({ config: Object.keys(values), ...more }); h.advance(0); await tick(); } };
}

for (const name of Object.keys(PAGES)) {
    test(`${name}: whoever has it open when it is switched off is taken to Home once`, async t => {
        const { h, went, flag, set, calls } = await opened(t, name);
        await set({ [flag]: false });
        assert.deepEqual(went, ['#/home']);
        const drawn = calls.length;
        await set({ [flag]: true });
        await set({ [flag]: false });
        h.advance(WAIT);
        assert.deepEqual(went, ['#/home'], 'the page that was left no longer moves anybody');
        assert.equal(calls.length, drawn, 'nor draws');
        assert.equal(h.pending(), 0);
        assert.deepEqual(h.errors, []);
    });
    test(`${name}: opened before it was switched on, it is there once it is`, async t => {
        const { h, view, flag, set, arrive } = await opened(t, name, { ready: false });
        assert.equal(view.querySelector('#je-error').style.display, 'block');
        await set({ [flag]: true });
        assert.equal(view.querySelector('#je-error').style.display, 'none');
        arrive();
        h.advance(POLL);
        assert.equal(view.querySelector('#je-loading'), null);
        assert.equal(h.pending(), 0);
        assert.deepEqual(h.errors, []);
    });
    test(`${name}: a setting that is not the page's leaves it alone`, async t => {
        const { calls, went, set } = await opened(t, name);
        calls.length = 0;
        await set({ [`${name}UsePluginPages`]: false, SomethingElse: true });
        assert.deepEqual([calls, went], [[], []]);
    });
}

test('other words draw the pages anew whose features do not do so themselves', async t => {
    for (const name of ['ActivityPage', 'CatchUpPage', 'LeavingSoonPage']) {
        const { calls, set } = await opened(t, name);
        calls.length = 0;
        await set({}, { words: true });
        assert.deepEqual(calls, ['drawn'], name);
    }
});

test('Activity: another section draws the page anew, other answers only bring it up to date', async t => {
    const { calls, set } = await opened(t, 'ActivityPage');
    calls.length = 0;
    for (const name of ['ActivityFeedShowActiveStreams', 'ActivityFeedShowWatched', 'ActivityFeedShowFavorited', 'ActivityFeedShowReviewed', 'ShowUserReviews', 'ActiveStreamsEnabled']) await set({ [name]: true });
    assert.deepEqual(calls, Array(6).fill('drawn'));
    calls.length = 0;
    await set({}, { answers: true });
    assert.deepEqual(calls, ['brought up to date']);
});

test('the real Activity page on Plugin Pages: sections come and go, the chosen person stays, and leaving still ends it', async t => {
    const { live, change } = liveFixture();
    const entry = (type, id, user) => ({ ActivityType: type, UserId: user, UserName: user, Timestamp: Date.now() - 3_600_000, Item: { Id: id, Name: id }, Progress: 0.5 });
    const JE = { live, internals: {}, pluginConfig: { ActivityFeedEnabled: true, ActivityFeedShowWatched: true }, t: () => '', session: people().session,
        core: { api: { plugin: async () => ({ items: [entry('Watched', 'a', 'Pat'), entry('Watched', 'b', 'Kim'), entry('Favorited', 'c', 'Pat')] }) }, ui: { skeletonGridHtml: () => '' } } };
    const h = createPluginHost(t, { JE, client: { getImageUrl: () => '' } });
    h.load('extras/activity-page.js');
    const view = await h.open('ActivityPage');
    h.advance(POLL);
    await idle();
    const names = () => [...view.querySelectorAll('.je-activity-item-name')].map(name => name.textContent);
    assert.deepEqual(names(), ['a', 'b']);
    const person = () => view.querySelector('.je-activity-filter');
    person().value = 'Pat';
    person().dispatchEvent(new h.window.Event('change'));
    assert.deepEqual(names(), ['a']);
    JE.pluginConfig.ActivityFeedShowFavorited = true;
    change({ config: ['ActivityFeedShowFavorited'] });
    await idle();
    assert.deepEqual([names(), person().value], [['a', 'c'], 'Pat']);
    change({ answers: true });
    await idle();
    assert.deepEqual([names(), person().value], [['a', 'c'], 'Pat']);
    await h.leave();
    assert.deepEqual(names(), []);
    assert.deepEqual(h.errors, []);
});
