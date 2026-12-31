import { spoilerState as stateFixture } from '../../helpers/spoiler-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred, plain } from '../../helpers/harness.mjs';
import { advance, settle } from '../../helpers/runtime/clock.mjs';

const entries = ['ids', 'state', 'image-refresh', 'snooze', 'dialog', 'identity', 'styles', 'settings-tab', 'seerr-toggle', 'detail-button', 'watched-refresh', 'index'];
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
function setup(t, plugin = async () => stateFixture(), options = {}) {
    const auth = { user: 'alice', server: 'one', fail: false };
    const calls = [], toasts = [], invalidations = [];
    const h = createHarness({ html: '<div id="itemDetailPage"><h1 class="itemName">Title</h1><div class="detailButtons"><button class="btnMoreCommands"></button></div></div>',
        JE: { pluginConfig: { SpoilerBlurEnabled: true }, t: key => key, icon: () => '', IconName: { BLUR_ON: 'blur_on' }, toast: text => toasts.push(text),
            core: { api: { plugin(path, opts) { calls.push({ path, opts, user: auth.user, server: auth.server }); return plugin(path, opts); }, manager: { clearCacheMatching: key => invalidations.push(key) } }, ui: { injectCss() {} } } },
        apiClient: { getCurrentUserId: () => auth.user, serverId: () => auth.server,
            setAuthenticationInfo(_token, user) { if (auth.fail) throw new Error('credential failure'); auth.user = user; } },
        ...options });
    t.after(() => h.close());
    for (const entry of ['navigation', 'session', 'lifecycle']) h.load(`core/${entry}.js`);
    for (const entry of entries) h.load(`enhanced/spoilerguard/${entry}.js`);
    return { ...h, auth, calls, toasts, invalidations, sg: h.JE.internals.spoilerGuard,
        change(user = 'bob') { h.window.ApiClient.setAuthenticationInfo('test-token', user); },
        server(server = 'two') { auth.server = server; h.JE.session.checkNow('test-server'); } };
}

test('all ordered emitted entries share the same state owner and retain the public facade', async t => {
    const h = setup(t, async path => path === '/spoiler-blur/series' ? stateFixture({ Series: { 'AA-BB': {} } }) : {});
    await h.sg.whenLoaded();
    assert.equal(h.JE.spoilerBlur.isEnabledFor('aabb'), true);
    await h.sg.disableForSeries('aabb');
    assert.equal(h.JE.spoilerBlur.isEnabledFor('aabb'), false);
    h.JE.spoilerBlur.init();
    assert.equal(h.calls.filter(call => call.path === '/spoiler-blur/series').length, 1);
});

for (const payload of [null, [], stateFixture({ Series: [] }), stateFixture({ Prefs: { HideRatings: 'false' } }), stateFixture({ Movies: { aa: null } })]) {
    test(`untrusted state fails closed: ${JSON.stringify(payload)}`, async t => {
        const h = setup(t, async () => payload);
        h.expectConsoleError(/state load failed/);
        await h.sg.whenLoaded();
        assert.equal(h.sg.isLoaded(), true);
        assert.equal(h.sg.isLoadOk(), false);
        h.sg.addSpoilerBlurButton('aa', h.document.querySelector('#itemDetailPage'), 'Movie');
        assert.equal(h.document.querySelector('.je-spoiler-blur-btn'), null);
    });
}

test('failed old-account response cannot settle or expose the new account state', async t => {
    const first = deferred(), second = deferred(); let loads = 0;
    const h = setup(t, () => ++loads === 1 ? first.promise : second.promise);
    const old = h.sg.whenLoaded();
    h.change();
    assert.equal(h.calls[0].opts.signal.aborted, true);
    const next = h.sg.whenLoaded();
    first.reject(new Error('old account denied'));
    await old;
    assert.equal(h.sg.isLoaded(), false);
    second.resolve(stateFixture({ Movies: { bb: {} } })); await next;
    assert.equal(h.sg.isMovieEnabledFor('bb'), true);
    assert.equal(h.sg.isLoadOk(), true);
});

test('server switch cancels mutation effects and guarded cache invalidation', async t => {
    const response = deferred();
    const h = setup(t, async (_path, opts) => opts?.method ? response.promise : stateFixture());
    await h.sg.whenLoaded();
    const write = h.sg.enableForMovie('aa');
    h.server(); response.resolve({}); await write;
    assert.equal(h.sg.isMovieEnabledFor('aa'), false);
    assert.deepEqual(h.invalidations, []);
    assert.equal(h.calls.at(-1).opts.signal.aborted, true);
});

test('failed authentication resets state and restores only the actual identity cookie', async t => {
    const h = setup(t, async () => stateFixture({ Series: { aa: {} } })); await h.sg.whenLoaded();
    h.auth.fail = true;
    assert.throws(() => h.change(), /credential failure/);
    assert.equal(h.JE.session.getUserId(), 'alice');
    assert.match(h.document.cookie, /je-spoiler-uid=alice/);
    assert.equal(h.sg.isLoaded(), false);
    assert.equal(h.sg.hasAnyState(), false);
    await h.sg.whenLoaded(); assert.equal(h.sg.isEnabledFor('aa'), true);
});

for (const cancel of ['identity', 'navigation']) {
    test(`open confirmation cancels on ${cancel} and a late callback cannot snooze or write`, async t => {
        const h = setup(t); await h.sg.whenLoaded();
        let finish;
        h.window.Dashboard = { confirm(html, _title, callback) { h.document.body.insertAdjacentHTML('beforeend', html); finish = callback; } };
        const pending = h.sg.confirmDisableSpoiler(); await tick();
        const box = h.document.querySelector('input[type=checkbox]'); box.checked = true;
        box.dispatchEvent(new h.window.Event('change', { bubbles: true }));
        if (cancel === 'identity') h.change(); else h.JE.core.lifecycle.get('spoiler-guard-dialog').teardown();
        assert.equal(await pending, false);
        finish(true);
        assert.equal(h.window.localStorage.length, 0);
        assert.equal(h.calls.filter(call => call.opts?.method).length, 0);
    });
}

test('detail confirmation cannot disable an old title as the next user', async t => {
    const h = setup(t, async () => stateFixture({ Series: { aa: {} } })); await h.sg.whenLoaded();
    let finish; h.window.Dashboard = { confirm(_html, _title, callback) { finish = callback; } };
    h.sg.addSpoilerBlurButton('aa', h.document.querySelector('#itemDetailPage'), 'Series');
    h.document.querySelector('.je-spoiler-blur-btn').click(); await tick();
    h.change(); finish(true); await tick();
    assert.equal(h.calls.filter(call => call.opts?.method).length, 0);
    assert.equal(h.document.querySelector('.je-spoiler-blur-btn'), null);
});

test('settings waiting for state never write on a switched identity; rebinding has one listener', async t => {
    const pending = deferred();
    const h = setup(t, () => pending.promise);
    const ctx = { presetBoxBackground: 'black', toggleAccentColor: 'white', help: h.document.body, resetAutoCloseTimer() {} };
    h.document.body.innerHTML = h.sg.buildSettingsHtml(ctx);
    h.sg.wireSettings(ctx); h.sg.wireSettings(ctx);
    const box = h.document.querySelector('#sbPrefHideRatings'); box.checked = false;
    box.dispatchEvent(new h.window.Event('change')); h.change();
    pending.resolve(stateFixture()); await tick();
    assert.equal(h.calls.filter(call => call.opts?.method).length, 0);
    h.JE.core.api.plugin = async (path, opts) => { h.calls.push({ path, opts }); return opts?.method ? {} : stateFixture(); };
    await h.sg.whenLoaded(); h.sg.wireSettings(ctx); h.sg.wireSettings(ctx); await tick();
    box.checked = false; box.dispatchEvent(new h.window.Event('change')); await tick();
    assert.equal(h.calls.filter(call => call.opts?.method).length, 1);
});

test('settings keep the server-returned canonical preferences', async t => {
    const h = setup(t, async (_path, opts) => opts?.method ? { prefs: { HideRatings: null, HideReviews: false } } : stateFixture());
    await h.sg.whenLoaded(); await h.sg.setUserPrefs({ HideRatings: false });
    assert.deepEqual(plain(h.sg.getUserPrefs()), { HideRatings: null, HideReviews: false });
});

test('Seerr pending enable has no stale toast or modal refresh after a user switch', async t => {
    const response = deferred(); const opened = [];
    const h = setup(t, async (_path, opts) => opts?.method ? response.promise : stateFixture()); await h.sg.whenLoaded();
    h.JE.jellyseerrMoreInfo = { open: (...args) => opened.push(args) };
    const modal = h.document.createElement('div'); modal.className = 'je-more-info-modal';
    const button = h.sg.buildSeerrToggle({ id: 42 }, 'tv'); modal.append(button); h.document.body.append(modal);
    button.click(); await tick(); h.change(); response.resolve({ promoted: 'pending' }); await tick();
    assert.deepEqual(h.toasts, []); assert.deepEqual(opened, []);
    const sent = h.calls.length; button.click(); await tick();
    assert.equal(h.calls.length, sent, 'the window of the user before'); assert.equal(h.sg.hasAnyState(), false);
});

for (const answers of [true, false]) test(`switched off in the Seerr window it stays off when the window cannot be read again (${answers ? 'every' : 'not every'} copy went through)`, async t => {
    const Movies = { aa: {} };
    const h = setup(t, async (path, opts) => {
        if (!opts?.method) return stateFixture({ Movies });
        if (path.endsWith('/bb') && !answers) throw new Error('offline');
        if (path.endsWith('/aa')) delete Movies.aa;
        return { removed: true };
    });
    await h.sg.whenLoaded();
    h.JE.jellyseerrMoreInfo = { open: () => Promise.reject(new Error('offline')) };
    h.window.Dashboard = { confirm(_html, _title, callback) { callback(true); } };
    const modal = h.document.createElement('div'); modal.className = 'je-more-info-modal';
    const button = h.sg.buildSeerrToggle({ id: 42, jeSpoilerGuard: true, jeSpoilerGuardItems: ['aa', 'bb'] }, 'movie');
    modal.append(button); h.document.body.append(modal);
    assert.equal(button.getAttribute('aria-pressed'), 'true');
    button.click(); for (let i = 0; i < 6; i++) await tick();
    // While a copy is still guarded on the server the button says so.
    assert.equal(button.getAttribute('aria-pressed'), String(!answers)); assert.equal(button.disabled, false);
});

for (const [scope, on, words] of [[async () => ({ inScope: true }), true, 'inherited_hint'], [async () => { throw new Error('offline'); }, true, 'pending_error_toast'], [async () => ({ inScope: false }), false, 'pending_disabled_toast']]) test(`a film switched off in the Seerr window that a collection may still guard: the button says ${on ? 'on' : 'off'}`, async t => {
    const Movies = { aa: {} };
    const h = setup(t, async (path, opts) => {
        if (path.endsWith('/in-scope')) return scope();
        if (!opts?.method) return stateFixture({ Movies, Collections: { cc: {} } });
        if (path.endsWith('/aa')) delete Movies.aa;
        return { removed: true };
    });
    await h.sg.whenLoaded();
    h.JE.jellyseerrMoreInfo = { open: () => Promise.reject(new Error('offline')) };
    h.window.Dashboard = { confirm(_html, _title, callback) { callback(true); } };
    const modal = h.document.createElement('div'); modal.className = 'je-more-info-modal'; h.document.body.append(modal);
    const details = { id: 42, jeSpoilerGuard: true, jeSpoilerGuardItems: ['aa'] };
    const button = h.sg.buildSeerrToggle(details, 'movie'); modal.append(button);
    button.click(); for (let i = 0; i < 8; i++) await tick();
    assert.equal(button.getAttribute('aria-pressed'), String(on));
    assert.deepEqual(h.toasts, [`spoiler_blur_${words}`]);
    // The window draws its buttons anew from the same answer after a request or in another language.
    assert.equal(h.sg.buildSeerrToggle(details, 'movie').getAttribute('aria-pressed'), String(on));
});

test('the Seerr window keeps its Spoiler Guard button when the address behind it changes', async t => {
    const h = setup(t, async (_path, opts) => opts?.method ? { promoted: 'pending' } : stateFixture()); await h.sg.whenLoaded();
    const modal = h.document.createElement('div'); modal.className = 'je-more-info-modal';
    const button = h.sg.buildSeerrToggle({ id: 42 }, 'tv'); modal.append(button); h.document.body.append(modal);
    h.window.history.pushState({}, '', '#/movies?tab=1'); await tick();
    button.click(); for (let i = 0; i < 4; i++) await tick();
    assert.equal(h.calls.filter(call => call.opts?.method === 'POST').length, 1);
    assert.equal(button.getAttribute('aria-pressed'), 'true');
});

test('malformed Seerr provider fields never reach write routes', async t => {
    const h = setup(t); await h.sg.whenLoaded();
    for (const data of [{ id: 42, jeSpoilerGuardItems: ['aa', {}] }, { id: {}, jeSpoilerGuard: true }, { id: 42, jeSpoilerGuardInherited: 'false' }]) {
        assert.throws(() => h.sg.buildSeerrToggle(data, 'movie'), /Invalid/);
    }
    assert.equal(h.calls.filter(call => call.opts?.method).length, 0);
});

test('snooze migrates its old deadline once and is isolated by server', async t => {
    const h = setup(t); await h.sg.whenLoaded();
    h.window.Date.now = () => 1000;
    h.window.localStorage.setItem('je-spoiler-disable-snooze:alice', '2000');
    assert.equal(h.sg.isDisableSnoozed(), true);
    h.server(); assert.equal(h.sg.isDisableSnoozed(), false);
    h.server('one'); assert.equal(h.sg.isDisableSnoozed(), true);
    h.window.Date.now = () => 2000; assert.equal(h.sg.isDisableSnoozed(), false);
});

test('watched fetch responses and scheduled refreshes are cancelled by identity changes', async t => {
    const response = deferred();
    const h = setup(t, async () => stateFixture({ Series: { aa: {} } }), { fetch: () => response.promise });
    await h.sg.whenLoaded(); let refreshed = 0;
    h.sg.refreshSpoilerableImages = () => refreshed++;
    const request = h.window.fetch('/UserPlayedItems/aa', { method: 'POST' });
    h.change(); response.resolve({ ok: true }); await request;
    await new Promise(resolve => setTimeout(resolve, 240));
    assert.equal(refreshed, 0);
});

test('watched installation restores host hooks on teardown and reinitializes once', async t => {
    const h = setup(t); await h.sg.whenLoaded();
    const wrapped = h.window.fetch;
    h.JE.core.lifecycle.teardownAll();
    assert.notEqual(h.window.fetch, wrapped);
    const original = h.window.fetch;
    h.sg.installWatchedRefresh();
    assert.notEqual(h.window.fetch, original);
    const installed = h.window.fetch; h.sg.installWatchedRefresh(); assert.equal(h.window.fetch, installed);
});

test('real pending response null Jellyfin IDs preserve pending enable and disable', async t => {
    const h = setup(t, async (_path, opts) => opts?.method === 'POST'
        ? { success: true, promoted: 'pending', jellyfinId: null, name: 'Title' }
        : opts?.method === 'DELETE' ? { success: true, removed: true, removedFrom: 'pending', jellyfinId: null } : stateFixture());
    await h.sg.whenLoaded();
    await h.sg.enableForTmdb('tv', 42); assert.equal(h.sg.isTmdbPending('tv', 42), true);
    await h.sg.disableForTmdb('tv', 42); assert.equal(h.sg.isTmdbPending('tv', 42), false);
});

test('malformed promotion does not add a pending or promoted policy entry', async t => {
    const h = setup(t, async (_path, opts) => opts?.method ? { promoted: 'movie', jellyfinId: null } : stateFixture());
    await h.sg.whenLoaded();
    await assert.rejects(h.sg.enableForTmdb('movie', 42), /Missing promoted/);
    assert.equal(h.sg.hasAnyState(), false);
});

test('movie scope fails closed while loading and rejects unavailable or stale policy', async t => {
    const pending = deferred();
    const h = setup(t, () => pending.promise);
    h.expectConsoleError(/state load failed/);
    const scope = h.sg.isMovieInScope('aa');
    pending.reject(new Error('offline'));
    await assert.rejects(scope, /state unavailable/);
    assert.equal(await h.sg.confirmDisableSpoiler(), false);
});

test('teardown invalidates delayed state success even when the transport ignores abort', async t => {
    const pending = deferred(); const h = setup(t, () => pending.promise);
    const load = h.sg.whenLoaded(); h.JE.core.lifecycle.teardownAll();
    pending.resolve(stateFixture({ Series: { aa: {} } })); await load;
    assert.equal(h.sg.isLoaded(), false); assert.equal(h.sg.hasAnyState(), false);
});

test('watched refresh timer is cancelled on teardown and XHR hooks restore cleanly', async t => {
    const h = setup(t, async () => stateFixture({ Series: { aa: {} } }), { fetch: async () => ({ ok: true }) });
    await h.sg.whenLoaded(); let refreshed = 0; h.sg.refreshSpoilerableImages = () => refreshed++;
    await h.window.fetch('/UserPlayedItems/aa', { method: 'DELETE' }); await tick();
    h.JE.core.lifecycle.get('spoiler-guard-watched').teardown();
    await new Promise(resolve => setTimeout(resolve, 240)); assert.equal(refreshed, 0);
    const open = h.window.XMLHttpRequest.prototype.open;
    h.JE.core.lifecycle.teardownAll(); assert.notEqual(h.window.XMLHttpRequest.prototype.open, open);
});

const settled = () => new Promise(resolve => setTimeout(resolve, 260));
test('going back right after an episode is marked watched still clears its picture, another user does not', async t => {
    const h = setup(t, async () => stateFixture({ Series: { aa: {} } }), { fetch: async () => ({ ok: true }) });
    await h.sg.whenLoaded(); let refreshed = 0; h.sg.refreshSpoilerableImages = () => refreshed++;
    await h.window.fetch('/UserPlayedItems/aa', { method: 'POST' }); await tick();
    h.window.history.pushState({}, '', '#/details?id=bb'); await settled();
    assert.equal(refreshed, 1);
    // The page is left before the server has answered.
    const late = deferred(); h.JE.core.lifecycle.get('spoiler-guard-watched-installation').teardown();
    h.window.fetch = () => late.promise; h.sg.installWatchedRefresh();
    const sent = h.window.fetch('/UserPlayedItems/aa', { method: 'POST' });
    h.window.history.pushState({}, '', '#/details?id=cc'); late.resolve({ ok: true }); await sent; await settled();
    assert.equal(refreshed, 2);
    await h.window.fetch('/UserPlayedItems/aa', { method: 'POST' }); await tick(); h.change(); await settled();
    assert.equal(refreshed, 2);
});

test('watched hooks another plugin wrapped do nothing once taken out, and never add up', async t => {
    const h = setup(t, async () => stateFixture({ Series: { aa: {} } }), { fetch: async () => ({ ok: true }) });
    await h.sg.whenLoaded();
    const life = h.JE.core.lifecycle.get('spoiler-guard-watched-installation'), Original = h.window.XMLHttpRequest;
    life.teardown();
    class FakeXHR extends h.window.EventTarget { status = 204; open() {} send() { this.dispatchEvent(new h.window.Event('loadend')); } }
    h.window.XMLHttpRequest = FakeXHR; t.after(() => { h.window.XMLHttpRequest = Original; });
    let asked = 0; h.sg.hasAnyState = () => { asked++; return false; };
    const wrap = () => {
        const { fetch } = h.window, { open, send } = FakeXHR.prototype;
        h.window.fetch = function(...args) { return fetch.apply(this, args); };
        FakeXHR.prototype.open = function(...args) { return open.apply(this, args); };
        FakeXHR.prototype.send = function(...args) { return send.apply(this, args); };
    };
    const mark = async () => {
        asked = 0; await h.window.fetch('/UserPlayedItems/aa', { method: 'POST' });
        const xhr = new FakeXHR(); xhr.open('POST', '/UserPlayedItems/aa'); xhr.send(); await tick(); return asked;
    };
    for (let i = 0; i < 3; i++) { h.sg.installWatchedRefresh(); wrap(); assert.equal(await mark(), 2, 'one answer for each of the two requests'); life.teardown(); }
    assert.equal(await mark(), 0, 'switched off');
});

test('a season marked watched loads the pictures once', async t => {
    const h = setup(t, async () => stateFixture({ Series: { aa: {} } }), { fetch: async () => ({ ok: true }) });
    await h.sg.whenLoaded(); let refreshed = 0; h.sg.refreshSpoilerableImages = () => refreshed++;
    let asks; h.sg.refreshSpoilerableImages = (...args) => { refreshed++; asks = args; };
    await Promise.all(['a1', 'a2', 'a3'].map(id => h.window.fetch(`/UserPlayedItems/${id}`, { method: 'POST' }))); await settled();
    assert.equal(refreshed, 1);
    const [concerned, stays] = asks;
    assert.deepEqual([['a2', 'x'], ['b1', 'sb-1-x'], ['b2', ''], ['b3', 'x']].map(args => concerned(...args)), [true, true, true, false], 'the watched ones, what the guard made, and what does not say');
    assert.equal(stays('a2'), true);
    await h.window.fetch('/UserPlayedItems/a1', { method: 'DELETE' }); await settled();
    assert.deepEqual(asks, [], 'guarded again: nobody says which, and what is seen goes at once');
});

test('closing settings right after a change still saves it, once the list is there, and releases checkbox listeners', async t => {
    const pending = deferred(); const h = setup(t, async (_path, opts) => opts?.method ? {} : pending.promise); let close;
    const panel = h.document.createElement('div'); h.document.body.append(panel);
    const ctx = { presetBoxBackground: 'black', toggleAccentColor: 'white', help: panel, resetAutoCloseTimer() {}, onClose(fn) { close = fn; } };
    panel.innerHTML = h.sg.buildSettingsHtml(ctx); h.sg.wireSettings(ctx);
    const box = panel.querySelector('#sbPrefHideRatings'); box.checked = false;
    box.dispatchEvent(new h.window.Event('change')); close(); panel.remove();
    pending.resolve(stateFixture()); await tick(); await tick();
    box.checked = true; box.dispatchEvent(new h.window.Event('change')); await tick();
    assert.deepEqual(h.calls.filter(call => call.opts?.method).map(call => plain(call.opts.body)), [{ HideRatings: false }]);
});

test('open settings free Spoiler Guard switches once a retry loads the list, and keep them greyed out until then', async t => {
    let reads = 0;
    const h = setup(t, async (_path, opts) => {
        if (opts?.method) return {};
        if (++reads <= 2) throw new Error('starting');
        return stateFixture({ Prefs: { HideRatings: false, SkipDisableConfirm: true } });
    });
    h.expectConsoleError(/state load failed/);
    await h.sg.whenLoaded();
    const panel = h.document.createElement('div'); h.document.body.append(panel);
    let close;
    const ctx = { presetBoxBackground: 'black', toggleAccentColor: 'white', help: panel, resetAutoCloseTimer() {}, onClose(fn) { close = fn; } };
    panel.innerHTML = h.sg.buildSettingsHtml(ctx);
    const active = new Set(), add = h.window.addEventListener.bind(h.window), remove = h.window.removeEventListener.bind(h.window);
    h.window.addEventListener = (type, fn, opts) => { active.add(fn); return add(type, fn, opts); };
    h.window.removeEventListener = (type, fn, opts) => { active.delete(fn); return remove(type, fn, opts); };
    h.sg.wireSettings(ctx);
    await settle();
    const boxes = [...panel.querySelectorAll('input[type="checkbox"][id^="sbPref"]')];
    assert.equal(boxes.every(box => box.disabled), true, 'greyed out after the failed load');

    // A state event while the list is still missing must never free the switches.
    h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed'));
    await settle();
    assert.equal(boxes.every(box => box.disabled), true, 'still greyed out on a stray event');

    // Second load fails too (5 s retry): switches stay greyed out.
    await advance(5000); await settle();
    assert.equal(reads, 2);
    assert.equal(h.sg.isLoadOk(), false);
    assert.equal(boxes.every(box => box.disabled), true, 'still greyed out after a failed retry');

    // Third load succeeds (10 s retry): switches reflect loaded prefs, become free, save works, and listener is gone.
    await advance(10_000); await settle();
    assert.equal(reads, 3);
    assert.equal(h.sg.isLoadOk(), true);
    assert.equal(boxes.every(box => !box.disabled), true, 'switches are free once the list arrives');
    assert.equal(panel.querySelector('#sbPrefHideRatings').checked, false);
    assert.equal(panel.querySelector('#sbPrefSkipDisableConfirm').checked, true);
    assert.equal(active.size, 0, 'stops listening once the list has arrived');

    const cast = panel.querySelector('#sbPrefHideCast'); cast.checked = false;
    cast.dispatchEvent(new h.window.Event('change')); await settle();
    assert.deepEqual(h.calls.filter(call => call.opts?.method).map(call => plain(call.opts.body)),
        [{ HideRatings: false, SkipDisableConfirm: true, HideCast: false }]);
    close();
});

test('a damaged list: the person is told once, everything counts as guarded, and the settings let them start anew', async t => {
    let damaged = true;
    const h = setup(t, async (path, opts) => {
        if (opts?.method) { damaged = false; return {}; }
        if (damaged) throw Object.assign(new Error('damaged'), { status: 503, responseJSON: { damaged: true } });
        return stateFixture({ Series: { aa: {} }, Prefs: { HideRatings: false } });
    });
    h.expectConsoleError(/state load failed/);
    await h.sg.whenLoaded(); await advance(60_000);
    assert.deepEqual([h.toasts, h.sg.isLoadOk()], [['spoiler_guard_damaged'], false], 'told once, however often it is read');

    const panel = h.document.createElement('div'); h.document.body.append(panel);
    const ctx = { presetBoxBackground: 'black', toggleAccentColor: 'white', help: panel, resetAutoCloseTimer() {}, onClose() {}, onHide(fn) { hide = fn; }, onShowAgain(fn) { show = fn; } };
    let hide, show;
    panel.innerHTML = h.sg.buildSettingsHtml(ctx); h.sg.wireSettings(ctx); await settle();
    const boxes = [...panel.querySelectorAll('input[type="checkbox"][id^="sbPref"]')], anew = () => [...panel.querySelectorAll('button')].find(button => button.textContent === 'start_anew');
    assert.match(panel.textContent, /spoiler_guard_damaged/); assert.equal(boxes.every(box => box.disabled), true);
    const press = async answer => {
        anew().click(); await settle();
        // The open settings refuse every press and the focus beside themselves (shared/page-hold.ts).
        const question = panel.querySelector('.je-question'); assert.ok(question, 'the question lies in the settings');
        if (answer) question.querySelector(answer).click(); else hide();
        await settle(); assert.equal(h.document.querySelector('.je-question'), null);
        if (!answer) { show(); await settle(); }
    };
    await press('.je-question-no');
    await press(null);
    assert.equal(h.calls.some(call => call.opts?.method), false, 'only after a yes');
    await press('.je-question-yes');
    assert.deepEqual(h.calls.filter(call => call.opts?.method).map(call => [call.path, call.opts.method, plain(call.opts.body)]), [['/user-settings/alice/spoilerblur.json', 'POST', { StartAnew: true }]]);
    assert.deepEqual([h.sg.isLoadOk(), h.sg.isEnabledFor('aa'), boxes.some(box => box.disabled), panel.querySelector('#sbPrefHideRatings').checked], [true, true, false, false]);
    assert.doesNotMatch(panel.textContent, /damaged|start_anew/);
});

test('a change refused because the list got damaged meanwhile: the person is told what is wrong, and no guard is taken for off', async t => {
    let damaged = false;
    const h = setup(t, async () => { if (damaged) throw Object.assign(new Error('damaged'), { status: 503, responseJSON: { damaged: true } }); return stateFixture({ Series: { aa: {} } }); });
    h.expectConsoleError(/state load failed/);
    await h.sg.whenLoaded();
    damaged = true;
    await assert.rejects(h.sg.disableForSeries('aa')); await settle();
    assert.deepEqual([h.toasts, h.sg.isLoadOk(), h.sg.isEnabledFor('aa')], [['spoiler_guard_damaged'], false, true]);
});

test('settings opened before a damaged list was read show that it is damaged, and it goes when the file was repaired meanwhile', async t => {
    let damaged = true; const first = deferred();
    const h = setup(t, async () => { if (!damaged) return stateFixture(); await first.promise; throw Object.assign(new Error('damaged'), { status: 503, responseJSON: { damaged: true } }); });
    h.expectConsoleError(/state load failed/);
    const panel = h.document.createElement('div'); h.document.body.append(panel);
    const ctx = { presetBoxBackground: 'black', toggleAccentColor: 'white', help: panel, resetAutoCloseTimer() {}, onClose() {} };
    panel.innerHTML = h.sg.buildSettingsHtml(ctx); h.sg.wireSettings(ctx); await settle();
    assert.doesNotMatch(panel.textContent, /damaged/);
    first.resolve(); await settle();
    assert.match(panel.textContent, /spoiler_guard_damaged/);
    damaged = false; await advance(5000); await settle();
    assert.doesNotMatch(panel.textContent, /damaged/);
});

test('closing settings while Spoiler Guard waits for its list stops listening, and reopening frees switches once an empty list arrives', async t => {
    const trackWindow = h => {
        const active = new Set(), add = h.window.addEventListener.bind(h.window), remove = h.window.removeEventListener.bind(h.window);
        h.window.addEventListener = (type, fn, opts) => { active.add(fn); return add(type, fn, opts); };
        h.window.removeEventListener = (type, fn, opts) => { active.delete(fn); return remove(type, fn, opts); };
        return active;
    };

    // Closed permanently via onClose before the retry succeeds.
    let fail = true;
    const closed = setup(t, async () => { if (fail) throw new Error('starting'); return stateFixture(); });
    closed.expectConsoleError(/state load failed/);
    await closed.sg.whenLoaded();
    const p1 = closed.document.createElement('div'); closed.document.body.append(p1);
    let onClose;
    const ctx1 = { presetBoxBackground: 'black', toggleAccentColor: 'white', help: p1, resetAutoCloseTimer() {}, onClose(fn) { onClose = fn; } };
    p1.innerHTML = closed.sg.buildSettingsHtml(ctx1);
    const active1 = trackWindow(closed);
    closed.sg.wireSettings(ctx1); await settle();
    const boxes1 = [...p1.querySelectorAll('input[type="checkbox"][id^="sbPref"]')];
    assert.equal(boxes1.every(box => box.disabled), true);
    onClose(); p1.remove();
    assert.equal(active1.size, 0, 'nothing keeps listening after onClose');
    fail = false; await advance(5000); await settle();
    assert.equal(closed.sg.isLoadOk(), true);
    assert.equal(boxes1.every(box => box.disabled), true, 'closed panel stays untouched');

    // Hidden via onHide (kept panel), then reopened via onShowAgain before an empty default list arrives.
    let fail2 = true;
    const kept = setup(t, async () => { if (fail2) throw new Error('starting'); return stateFixture(); });
    kept.expectConsoleError(/state load failed/);
    await kept.sg.whenLoaded();
    const p2 = kept.document.createElement('div'); kept.document.body.append(p2);
    let onHide, onShowAgain;
    const ctx2 = { presetBoxBackground: 'black', toggleAccentColor: 'white', help: p2, resetAutoCloseTimer() {}, onHide(fn) { onHide = fn; }, onShowAgain(fn) { onShowAgain = fn; } };
    p2.innerHTML = kept.sg.buildSettingsHtml(ctx2);
    const active2 = trackWindow(kept);
    kept.sg.wireSettings(ctx2); await settle();
    const boxes2 = [...p2.querySelectorAll('input[type="checkbox"][id^="sbPref"]')];
    assert.equal(boxes2.every(box => box.disabled), true);
    onHide?.(); p2.remove();
    assert.equal(active2.size, 0, 'nothing keeps listening after onHide');
    kept.document.body.append(p2); onShowAgain?.(); await settle();
    assert.equal(boxes2.every(box => box.disabled), true, 'still greyed out when reopened before the list arrives');
    fail2 = false; await advance(5000); await settle();
    assert.equal(kept.sg.isLoadOk(), true);
    assert.equal(boxes2.every(box => !box.disabled), true, 'switches are free even when the recovered list is empty');
    assert.equal(active2.size, 0, 'stops listening once the list has arrived');
});

test('open Seerr window frees its Spoiler Guard button once a retry loads the list, keeps it off until then, and stops listening on close, user switch or feature off', async t => {
    const trackWindow = h => {
        const active = new Set(), add = h.window.addEventListener.bind(h.window), remove = h.window.removeEventListener.bind(h.window);
        h.window.addEventListener = (type, fn, opts) => { active.add(fn); return add(type, fn, opts); };
        h.window.removeEventListener = (type, fn, opts) => { active.delete(fn); return remove(type, fn, opts); };
        return active;
    };
    const openModal = (h, data, mediaType = 'tv', onClose) => {
        const modal = h.document.createElement('div');
        modal.className = 'je-more-info-modal';
        const mount = h.document.createElement('div');
        modal.append(mount);
        h.document.body.append(modal);
        h.sg.appendSeerrToggle(mount, data, mediaType, onClose);
        return { modal, button: mount.querySelector('.je-spoiler-pending-btn') };
    };

    // Two failed reads, then the 10 s retry succeeds with this title pending.
    let reads = 0;
    const h = setup(t, async (path, opts) => {
        if (opts?.method) return { removed: true, removedFrom: 'pending' };
        if (++reads <= 2) throw new Error('starting');
        return stateFixture({ PendingTmdb: { 'tv:42': {} } });
    });
    h.expectConsoleError(/state load failed/);
    await h.sg.whenLoaded();
    h.window.Dashboard = { confirm(_html, _title, callback) { callback(true); } };
    const active = trackWindow(h);
    const { button } = openModal(h, { id: 42, jeSpoilerGuard: true }, 'tv');
    await settle();
    assert.equal(button.disabled, true, 'disabled after initial failure');
    assert.equal(button.getAttribute('aria-pressed'), 'true');
    button.click(); await settle();
    assert.equal(h.calls.filter(call => call.opts?.method).length, 0, 'cannot switch off while unknown');

    // A stray event while the list is still missing must never free the button.
    h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed'));
    await settle();
    assert.equal(button.disabled, true, 'stays disabled on a stray event');

    // Second load fails too (5 s retry): stays disabled.
    await advance(5000); await settle();
    assert.equal(reads, 2);
    assert.equal(h.sg.isLoadOk(), false);
    assert.equal(button.disabled, true, 'stays disabled after failed retry');

    // Third load succeeds (10 s retry): button becomes usable, shows pending state, stops listening, and works.
    await advance(10_000); await settle();
    assert.equal(reads, 3);
    assert.equal(h.sg.isLoadOk(), true);
    assert.equal(button.disabled, false, 'usable once the list arrives');
    assert.equal(button.getAttribute('aria-pressed'), 'true');
    assert.match(button.textContent, /spoiler_blur_pending_button_on/);
    assert.equal(active.size, 0, 'stops listening once the list has arrived');
    button.click(); await settle();
    assert.deepEqual(h.calls.filter(call => call.opts?.method).map(call => `${call.opts.method} ${call.path}`), ['DELETE /spoiler-blur/pending/tv/42']);
    assert.equal(button.getAttribute('aria-pressed'), 'false');

    // A title guarded through a collection stays disabled even after recovery.
    let failInherited = true;
    const inh = setup(t, async () => { if (failInherited) throw new Error('starting'); return stateFixture(); });
    inh.expectConsoleError(/state load failed/);
    await inh.sg.whenLoaded();
    const inhActive = trackWindow(inh);
    const { button: inhBtn } = openModal(inh, { id: 42, jeSpoilerGuard: true, jeSpoilerGuardInherited: true }, 'movie');
    await settle();
    assert.equal(inhBtn.disabled, true);
    failInherited = false; await advance(5000); await settle();
    assert.equal(inh.sg.isLoadOk(), true);
    assert.equal(inhBtn.disabled, true, 'collection-inherited status stays disabled');
    assert.equal(inhActive.size, 0);

    // Focused button pressed before initial load failed keeps focus, clears aria-disabled on recovery, and works.
    let firstReject;
    let focusReads = 0;
    const focused = setup(t, async (_path, opts) => {
        if (opts?.method) return { promoted: 'pending' };
        if (++focusReads === 1) return new Promise((_resolve, reject) => { firstReject = reject; });
        return stateFixture();
    });
    focused.expectConsoleError(/state load failed/);
    const { button: focusBtn } = openModal(focused, { id: 77 }, 'tv');
    focusBtn.focus(); focusBtn.click();
    firstReject(new Error('starting')); await settle();
    assert.deepEqual([focusBtn.disabled, focusBtn.getAttribute('aria-disabled'), focused.document.activeElement === focusBtn], [false, 'true', true]);
    await advance(5000); await settle();
    assert.deepEqual([focusBtn.disabled, focusBtn.getAttribute('aria-disabled'), focused.document.activeElement === focusBtn], [false, null, true]);
    focusBtn.click(); await settle();
    assert.equal(focused.calls.filter(call => call.opts?.method === 'POST').length, 1);

    // Closing the window, switching user, or turning Spoiler Guard off stops listening immediately.
    for (const end of ['close', 'user', 'off']) {
        let fail = true;
        const c = setup(t, async () => { if (fail) throw new Error('starting'); return stateFixture(); });
        c.expectConsoleError(/state load failed/);
        await c.sg.whenLoaded();
        const listeners = trackWindow(c);
        let close;
        const { modal, button: btn } = openModal(c, { id: 42 }, 'tv', fn => { close = fn; });
        await settle();
        assert.equal(btn.disabled, true);
        assert.equal(listeners.size, 1, `${end}: listening while waiting`);
        if (end === 'close') { close(); modal.remove(); }
        else if (end === 'user') c.change();
        else { c.JE.pluginConfig.SpoilerBlurEnabled = false; c.sg.endState(); }
        assert.equal(listeners.size, 0, `${end}: nothing keeps listening`);
        fail = false; await advance(5000); await settle();
        assert.equal(btn.disabled, true, `${end}: button stays disabled`);
    }
});

test('open details page adds its Spoiler Guard button once a retry loads the list, never before, and stops listening on navigation, user switch or feature off', async t => {
    const trackWindow = h => {
        const active = new Set(), add = h.window.addEventListener.bind(h.window), remove = h.window.removeEventListener.bind(h.window);
        h.window.addEventListener = (type, fn, opts) => { active.add(fn); return add(type, fn, opts); };
        h.window.removeEventListener = (type, fn, opts) => { active.delete(fn); return remove(type, fn, opts); };
        return active;
    };

    // Two failed reads, then the 10 s retry succeeds with another version of the movie guarded.
    let reads = 0;
    const h = setup(t, async (_path, opts) => {
        if (opts?.method) return { removed: true, movieIds: ['aa01', 'aa02'] };
        if (++reads <= 2) throw new Error('starting');
        return stateFixture({ Movies: { aa01: {} } });
    }, { url: 'http://jellyfin.test/web/index.html#/details?id=aa02' });
    h.expectConsoleError(/state load failed/);
    await h.sg.whenLoaded();
    h.window.Dashboard = { confirm(_html, _title, callback) { callback(true); } };
    const page = h.document.querySelector('#itemDetailPage');
    const active = trackWindow(h);

    // Repeated calls while unknown neither place a button nor pile up listeners.
    h.sg.addSpoilerBlurButton('aa02', page, 'Movie', ['aa01', 'aa02']);
    h.sg.addSpoilerBlurButton('aa02', page, 'Movie', ['aa01', 'aa02']);
    await settle();
    assert.equal(page.querySelectorAll('.je-spoiler-blur-btn').length, 0, 'no button while list is unknown');
    assert.ok(active.size <= 1, 'no duplicate listeners while waiting');

    // Stray state event while still unknown adds nothing.
    h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed'));
    await settle();
    assert.equal(page.querySelectorAll('.je-spoiler-blur-btn').length, 0);

    // Second load fails too (5 s retry): still no button.
    await advance(5000); await settle();
    assert.equal(reads, 2);
    assert.equal(page.querySelectorAll('.je-spoiler-blur-btn').length, 0);

    // Third load succeeds (10 s retry): one button appears before More, shows the guard, stops listening, and works.
    await advance(10_000); await settle();
    assert.equal(reads, 3);
    assert.equal(h.sg.isLoadOk(), true);
    const buttons = page.querySelectorAll('.je-spoiler-blur-btn');
    assert.equal(buttons.length, 1, 'button appears once');
    assert.equal(buttons[0].nextElementSibling?.classList.contains('btnMoreCommands'), true, 'placed before More');
    assert.equal(buttons[0].getAttribute('aria-pressed'), 'true', 'reflects guarded movie version');
    assert.equal(active.size, 0, 'stops listening once the list has arrived');
    buttons[0].click(); await settle();
    assert.deepEqual(h.calls.filter(call => call.opts?.method).map(call => `${call.opts.method} ${call.path}`), ['DELETE /spoiler-blur/movies/aa02']);
    assert.equal(buttons[0].getAttribute('aria-pressed'), 'false');

    // Initial load still in flight (not failed): first success emits no state-changed event, yet the button still appears.
    const slow = deferred();
    const inFlight = setup(t, () => slow.promise, { url: 'http://jellyfin.test/web/index.html#/details?id=bb' });
    const inFlightActive = trackWindow(inFlight);
    const inFlightPage = inFlight.document.querySelector('#itemDetailPage');
    inFlight.sg.addSpoilerBlurButton('bb', inFlightPage, 'Series');
    assert.equal(inFlightPage.querySelector('.je-spoiler-blur-btn'), null, 'no button while initial load is in flight');
    slow.resolve(stateFixture({ Series: { bb: {} } })); await settle();
    assert.equal(inFlightPage.querySelectorAll('.je-spoiler-blur-btn').length, 1, 'button appears after first load settles');
    assert.equal(inFlightPage.querySelector('.je-spoiler-blur-btn').getAttribute('aria-pressed'), 'true');
    assert.equal(inFlightActive.size, 0);

    // Season, Episode and Person never get a button or start listening.
    let failNonTitle = true;
    const nt = setup(t, async () => { if (failNonTitle) throw new Error('starting'); return stateFixture(); });
    nt.expectConsoleError(/state load failed/);
    await nt.sg.whenLoaded();
    const ntActive = trackWindow(nt);
    const ntPage = nt.document.querySelector('#itemDetailPage');
    for (const kind of ['Season', 'Episode', 'Person']) nt.sg.addSpoilerBlurButton('x1', ntPage, kind);
    await settle();
    assert.equal(ntActive.size, 0, 'unsupported types do not listen');
    failNonTitle = false; await advance(5000); await settle();
    assert.equal(ntPage.querySelector('.je-spoiler-blur-btn'), null, 'unsupported types get no button');

    // Navigating away (to Home, an Episode, or another title), switching user, or turning Spoiler Guard off stops listening.
    for (const end of ['home', 'episode', 'user', 'off']) {
        let fail = true;
        const c = setup(t, async () => { if (fail) throw new Error('starting'); return stateFixture({ Series: { aa: {} } }); },
            { url: 'http://jellyfin.test/web/index.html#/details?id=aa' });
        c.expectConsoleError(/state load failed/);
        await c.sg.whenLoaded();
        const listeners = trackWindow(c);
        const cPage = c.document.querySelector('#itemDetailPage');
        c.sg.addSpoilerBlurButton('aa', cPage, 'Series');
        await settle();
        assert.equal(listeners.size, 1, `${end}: listening while waiting`);
        if (end === 'home') c.window.history.pushState({}, '', '#/home');
        else if (end === 'episode') c.window.history.pushState({}, '', '#/details?id=ep1');
        else if (end === 'user') c.change();
        else { c.JE.pluginConfig.SpoilerBlurEnabled = false; c.sg.endState(); }
        assert.equal(listeners.size, 0, `${end}: nothing keeps listening`);
        fail = false; await advance(5000); await settle();
        assert.equal(cPage.querySelector('.je-spoiler-blur-btn'), null, `${end}: no button added to left or disabled page`);
    }
});

test('closing Seerr during disable confirmation cancels the mutation', async t => {
    const h = setup(t); await h.sg.whenLoaded(); let confirm;
    h.window.Dashboard = { confirm(_html, _title, callback) { confirm = callback; } };
    const modal = h.document.createElement('div'); modal.className = 'je-more-info-modal';
    const button = h.sg.buildSeerrToggle({ id: 42, jeSpoilerGuard: true }, 'tv'); modal.append(button); h.document.body.append(modal);
    button.click(); await tick(); modal.remove(); confirm(true); await tick();
    assert.equal(h.calls.filter(call => call.opts?.method).length, 0);
});

test('watched XHR refreshes only successful writes and cancels pending listeners on teardown', async t => {
    const h = setup(t, async () => stateFixture({ Series: { aa: {} } })); await h.sg.whenLoaded();
    h.JE.core.lifecycle.get('spoiler-guard-watched-installation').teardown();
    class FakeXHR extends h.window.EventTarget {
        status = 0;
        open(method, url, async, username, password) { this.args = [method, url, async, username, password]; }
        send(body) { this.body = body; }
    }
    h.window.XMLHttpRequest = FakeXHR;
    h.sg.installWatchedRefresh(); let refreshed = 0; h.sg.refreshSpoilerableImages = () => refreshed++;
    const xhr = new h.window.XMLHttpRequest();
    xhr.open('POST', '/UserPlayedItems/aa', false, 'user', 'pw'); xhr.send('body');
    assert.deepEqual(xhr.args, ['POST', '/UserPlayedItems/aa', false, 'user', 'pw']); assert.equal(xhr.body, 'body');
    xhr.status = 204; xhr.dispatchEvent(new h.window.Event('loadend'));
    await new Promise(resolve => setTimeout(resolve, 240)); assert.equal(refreshed, 1);
    const denied = new h.window.XMLHttpRequest(); denied.open('DELETE', '/UserPlayedItems/aa'); denied.send();
    denied.status = 403; denied.dispatchEvent(new h.window.Event('loadend'));
    const pending = new h.window.XMLHttpRequest(); pending.open('POST', '/UserPlayedItems/aa'); pending.send();
    h.JE.core.lifecycle.get('spoiler-guard-watched').teardown();
    pending.status = 200; pending.dispatchEvent(new h.window.Event('loadend'));
    await new Promise(resolve => setTimeout(resolve, 240)); assert.equal(refreshed, 1);
});

test('late Seerr mutation failure after account switching produces no stale toast', async t => {
    const response = deferred();
    const h = setup(t, async (_path, opts) => opts?.method ? response.promise : stateFixture()); await h.sg.whenLoaded();
    const modal = h.document.createElement('div'); modal.className = 'je-more-info-modal';
    const button = h.sg.buildSeerrToggle({ id: 42 }, 'movie'); modal.append(button); h.document.body.append(modal);
    button.click(); await tick(); h.change(); response.reject(new Error('old account denied')); await tick();
    assert.deepEqual(h.toasts, []); assert.equal(h.sg.hasAnyState(), false);
});

test('image presentation cookie never selects mutation identity or adds authorization fields', async t => {
    const h = setup(t); await h.sg.whenLoaded();
    h.document.cookie = 'je-spoiler-uid=someone-else; path=/';
    await h.sg.enableForMovie('aa', 'Title');
    const write = h.calls.at(-1);
    assert.equal(write.user, 'alice');
    assert.equal(write.path, '/spoiler-blur/movies/aa');
    assert.deepEqual(plain(write.opts.body), { MovieName: 'Title' });
    assert.equal(write.opts.headers, undefined); assert.equal(write.opts.auth, undefined);
});

// Every version of a film is a movie with its own id and page; the guard is on the film.
test('the button on another version\'s page shows the film\'s guard and switches it off for every version', async t => {
    const h = setup(t, async (_path, opts) => opts?.method ? {} : stateFixture({ Movies: { 'AA-01': {} } }));
    await h.sg.whenLoaded();
    const page = h.document.querySelector('#itemDetailPage');
    const pressed = () => h.document.querySelector('.je-spoiler-blur-btn').getAttribute('aria-pressed');
    h.sg.addSpoilerBlurButton('aa02', page, 'Movie', ['aa01', 'AA-02']);
    assert.equal(pressed(), 'true');
    assert.equal(h.sg.isMovieEnabledFor('aa02'), true);
    h.window.Dashboard = { confirm(_html, _title, callback) { callback(true); } };
    h.document.querySelector('.je-spoiler-blur-btn').click(); await tick();
    assert.equal(h.calls.at(-1).path, '/spoiler-blur/movies/aa02'); assert.equal(h.calls.at(-1).opts.method, 'DELETE');
    assert.equal(pressed(), 'false');
    // Back on the film's own page.
    h.sg.addSpoilerBlurButton('aa01', page, 'Movie', ['aa01', 'aa02']);
    assert.equal(pressed(), 'false');
    // On again, from there; the other page shows it too. A film with one version is untouched by all this.
    h.document.querySelector('.je-spoiler-blur-btn').click(); await tick();
    h.sg.addSpoilerBlurButton('aa02', page, 'Movie', ['aa01', 'aa02']);
    assert.equal(pressed(), 'true');
    h.sg.addSpoilerBlurButton('bb', page, 'Movie', ['bb']);
    assert.equal(pressed(), 'false');
});

// The entries of versions this browser never met came with the user's list.
test('switching a film off forgets the entry of every version the server removed', async t => {
    const h = setup(t, async (path, opts) => !opts?.method ? stateFixture({ Movies: { aa01: {}, 'AA-02': {}, aa03: {}, bb01: {}, bb02: {} } })
        : path.includes('/pending/') ? { removed: true, removedFrom: 'movie', jellyfinId: 'bb01', movieIds: ['bb01', 'bb02'] } : { removed: true, movieIds: ['aa01', 'aa02'] });
    await h.sg.whenLoaded();
    await h.sg.disableForMovie('aa01');
    assert.deepEqual(['aa01', 'aa02', 'aa03'].map(id => h.sg.isMovieEnabledFor(id)), [false, false, true]);
    await h.sg.disableForTmdb('movie', 603);
    assert.deepEqual(['bb01', 'bb02'].map(id => h.sg.isMovieEnabledFor(id)), [false, false]);
});

test('a film guarded under a version this page has not met is in scope on the server\'s word', async t => {
    const h = setup(t, async path => path.includes('in-scope') ? { inScope: true } : stateFixture({ Movies: { aa01: {} } }));
    await h.sg.whenLoaded();
    assert.equal(await h.sg.isMovieInScope('aa02'), true);
    assert.equal(h.calls.at(-1).path, '/spoiler-blur/movies/aa02/in-scope');
    // Its page names the versions: with those known and no collection guarded there is nothing to ask.
    const asked = h.calls.length;
    h.sg.addSpoilerBlurButton('bb', h.document.querySelector('#itemDetailPage'), 'Movie', ['bb']);
    assert.equal(await h.sg.isMovieInScope('bb'), false);
    assert.equal(h.calls.length, asked);
});

// The server strips tag data by SpoilerTagDataStripper.TagStripRevision: the tag, rating and title-or-description strips
// that are on for the user, and the guarded titles. The tag data is read again exactly when one of those changed.
function tagReloads(t, state, answer = {}, config = {}) {
    const h = setup(t, async (path, opts) => (opts?.method ? (typeof answer === 'function' ? answer(path, opts) : answer) : stateFixture(state)));
    Object.assign(h.JE.pluginConfig, config);
    h.reloads = 0;
    h.JE.tagPipeline = { invalidateServerCache() { h.reloads++; } };
    /** The Seerr toggle of one title in an open More Info modal, pressed. */
    h.press = async (data, kind) => {
        const modal = h.document.createElement('div'); modal.className = 'je-more-info-modal';
        const button = h.sg.buildSeerrToggle(data, kind); modal.append(button); h.document.body.append(modal);
        await h.sg.whenLoaded(); button.click();
        for (let i = 0; i < 6; i++) await tick();
    };
    return h;
}
const guarded = { Series: { aa: {} } };

for (const [name, prefs, config, reloads] of [
    ['genres shown', { HideTags: false }, {}, 1], ['ratings shown', { HideRatings: false }, {}, 1],
    ['titles and descriptions shown', { ReplaceEpisodeTitles: false, HideEpisodeDescriptions: false }, {}, 1],
    ['descriptions shown while titles are still replaced', { HideEpisodeDescriptions: false }, {}, 0],
    ['descriptions shown where only they are stripped', { HideEpisodeDescriptions: false }, { SpoilerReplaceTitle: false }, 1],
    ['a category the administrator does not strip', { HideTags: false }, { SpoilerStripTags: false }, 0],
    ['reviews shown', { HideReviews: false }, {}, 0], ['no confirmation', { SkipDisableConfirm: true }, {}, 0],
]) test(`saved preference, ${name}: tag data is read again ${reloads} time(s)`, async t => {
    const h = tagReloads(t, guarded, {}, config);
    await h.sg.whenLoaded(); await tick();
    assert.equal(h.reloads, 0, 'the first state is no change');
    await h.sg.setUserPrefs(prefs); await tick();
    assert.equal(h.reloads, reloads);
});

test('a preference saved with nothing guarded leaves the tag data alone', async t => {
    const h = tagReloads(t, {}); await h.sg.whenLoaded();
    await h.sg.setUserPrefs({ HideTags: false }); await tick();
    assert.equal(h.reloads, 0);
});

test('Hide Tags in the settings panel reads the tag data again', async t => {
    const h = tagReloads(t, guarded);
    const ctx = { presetBoxBackground: 'black', toggleAccentColor: 'white', help: h.document.body, resetAutoCloseTimer() {} };
    h.document.body.innerHTML = h.sg.buildSettingsHtml(ctx); h.sg.wireSettings(ctx); await tick();
    const box = h.document.querySelector('#sbPrefHideTags'); box.checked = false;
    box.dispatchEvent(new h.window.Event('change')); await tick(); await tick();
    assert.equal(h.reloads, 1);
});

test('a refused change leaves the tag data alone', async t => {
    const h = tagReloads(t, guarded, async () => { throw new Error('refused'); }); await h.sg.whenLoaded();
    h.expectConsoleError(/setUserPrefs failed/);
    await assert.rejects(h.sg.setUserPrefs({ HideTags: false }), /refused/); await tick();
    assert.equal(h.reloads, 0);
});

test('the Seerr toggle reads the tag data again for a title in the library, not for one still to come', async t => {
    const arrived = tagReloads(t, {}, { promoted: 'movie', jellyfinId: 'aa' });
    await arrived.press({ id: 42 }, 'movie');
    assert.equal(arrived.sg.isMovieEnabledFor('aa'), true); assert.equal(arrived.reloads, 1);
    const pending = tagReloads(t, {}, { promoted: 'pending' });
    await pending.press({ id: 42 }, 'movie');
    assert.equal(pending.sg.isTmdbPending('movie', 42), true); assert.equal(pending.reloads, 0);
});

test('the Seerr toggle taking the guard off every copy of a title reads the tag data again once', async t => {
    const h = tagReloads(t, { Movies: { aa: {}, bb: {}, cc: {} }, Prefs: { SkipDisableConfirm: true } },
        async path => (path.includes('/pending/') ? { removed: true, removedFrom: 'movie', jellyfinId: 'aa', movieIds: ['aa'] } : { removed: true, movieIds: [path.split('/').at(-1)] }));
    await h.press({ id: 42, jeSpoilerGuard: true, jeSpoilerGuardItems: ['bb', 'cc'] }, 'movie');
    assert.equal(h.sg.hasAnyState(), false); assert.equal(h.reloads, 1);
});

test('the detail page button reads the tag data again once, also when its page is left meanwhile, and not when nothing is stripped from tags', async t => {
    const page = h => { h.sg.addSpoilerBlurButton('bb', h.document.querySelector('#itemDetailPage'), 'Series'); return h.document.querySelector('.je-spoiler-blur-btn'); };
    const h = tagReloads(t, guarded); await h.sg.whenLoaded();
    page(h).click(); await tick(); await tick();
    assert.equal(h.sg.isEnabledFor('bb'), true); assert.equal(h.reloads, 1);

    const sent = deferred(), left = tagReloads(t, guarded, () => sent.promise); await left.sg.whenLoaded();
    const button = page(left); button.click(); button.remove(); sent.resolve({}); await tick(); await tick();
    assert.equal(left.sg.isEnabledFor('bb'), true); assert.equal(left.reloads, 1);

    const off = tagReloads(t, guarded, {}, { SpoilerStripTags: false, SpoilerStripRatings: false, SpoilerReplaceTitle: false, SpoilerStripOverview: false }); await off.sg.whenLoaded();
    page(off).click(); await tick(); await tick();
    assert.equal(off.sg.isEnabledFor('bb'), true); assert.equal(off.reloads, 0);
});

test('a change answered after another user signed in reads no tag data again', async t => {
    const sent = deferred(), h = tagReloads(t, guarded, () => sent.promise); await h.sg.whenLoaded();
    const saving = h.sg.setUserPrefs({ HideTags: false });
    h.change(); await h.sg.whenLoaded(); sent.resolve({}); await saving; await tick();
    assert.equal(h.reloads, 0);
});

// A title guarded before it was in the library gets its library entry on the server's own initiative: the list this page
// holds goes on naming it as pending.
test('a title that arrived since the list was read is guarded for a reader that waits for the list', async t => {
    let arrived = false;
    const h = setup(t, async () => arrived ? stateFixture({ Series: { aa: {} }, Movies: { bb: {} } }) : stateFixture({ PendingTmdb: { 'tv:42': {}, 'movie:43': {} } }));
    let rescans = 0; h.JE.tagPipeline = { invalidateServerCache() {}, clearProcessed() { rescans++; }, scheduleScan() {} };
    await h.sg.whenLoaded(); assert.equal(rescans, 1);
    let told = 0; h.window.addEventListener('je:spoiler-state-changed', () => told++);
    await h.sg.whenLoaded();
    assert.equal(h.sg.isEnabledFor('aa'), false); assert.equal(h.sg.isTmdbEnabled('tv', 42), true);
    assert.deepEqual([rescans, told], [1, 0], 'nothing changed');
    arrived = true;
    await h.sg.whenLoaded();
    assert.equal(h.sg.isEnabledFor('aa'), true);
    assert.equal(await h.sg.isMovieInScope('bb'), true);
    assert.deepEqual([rescans, told], [2, 1]);
    // Nothing is still to come, so nothing is asked any more.
    const asked = h.calls.length; await h.sg.whenLoaded(); assert.equal(h.calls.length, asked);
});

test('readers that wait at the same time share one read, and one that fails hides', async t => {
    const second = deferred(); let reads = 0;
    const h = setup(t, () => ++reads === 1 ? Promise.resolve(stateFixture({ PendingTmdb: { 'tv:42': {} } })) : second.promise);
    await h.sg.whenLoaded();
    const waiting = [h.sg.whenLoaded(), h.sg.whenLoaded()]; assert.equal(reads, 2);
    h.expectConsoleError(/state load failed/); second.reject(new Error('offline')); await Promise.all(waiting);
    assert.equal(h.sg.isLoadOk(), false); assert.equal(h.sg.isTmdbEnabled('tv', 42), true);
});

test('a guard switched on while the list is read again is not lost to the older answer', async t => {
    const read = deferred(), write = deferred(); let reads = 0;
    const h = setup(t, (_path, opts) => opts?.method ? write.promise : ++reads === 1 ? Promise.resolve(stateFixture({ PendingTmdb: { 'tv:42': {} } }))
        : reads === 2 ? read.promise : Promise.resolve(stateFixture({ Series: { cc: {} }, PendingTmdb: { 'tv:42': {} } })));
    await h.sg.whenLoaded();
    const waiting = h.sg.whenLoaded(), saving = h.sg.enableForSeries('cc');
    assert.equal(reads, 2);
    write.resolve({}); await saving;
    read.resolve(stateFixture({ PendingTmdb: { 'tv:42': {} } })); await waiting;
    assert.equal(h.sg.isEnabledFor('cc'), true); assert.equal(reads, 3);
});

test('the button of a title that arrived since the list was read shows its guard', async t => {
    let arrived = false;
    const h = setup(t, async () => arrived ? stateFixture({ Series: { aa: {} } }) : stateFixture({ PendingTmdb: { 'tv:42': {} } }));
    await h.sg.whenLoaded(); arrived = true;
    const page = h.document.querySelector('#itemDetailPage');
    h.sg.addSpoilerBlurButton('aa', page, 'Series'); h.sg.addSpoilerBlurButton('aa', page, 'Series');
    await tick();
    assert.equal(h.document.querySelector('.je-spoiler-blur-btn').getAttribute('aria-pressed'), 'true');
    assert.equal(h.calls.length, 2);
});

for (const [name, off] of [['detail page', h => h.sg.disableForMovie('aa01')], ['Seerr window', h => h.sg.disableForTmdb('movie', 603)]])
    test(`switched off in the ${name} by a server that cannot say which versions: the list is read again`, async t => {
        let stored = { aa01: {}, aa02: {}, bb: {} };
        const h = setup(t, async (path, opts) => {
            if (!opts?.method) return stateFixture({ Movies: stored });
            stored = { bb: {} };
            return path.includes('/pending/') ? { removed: true, removedFrom: 'movie', jellyfinId: 'aa01' } : { removed: true };
        });
        await h.sg.whenLoaded(); await off(h); await tick();
        assert.deepEqual(['aa01', 'aa02', 'bb'].map(id => h.sg.isMovieEnabledFor(id)), [false, false, true]);
    });
