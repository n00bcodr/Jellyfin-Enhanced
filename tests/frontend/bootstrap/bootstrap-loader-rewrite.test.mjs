import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHarness, deferred, plain } from '../helpers/harness.mjs';
import { bootstrapFixture } from '../contracts/fixtures.mjs';

const USER_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', USER_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const payload = (extra = {}) => bootstrapFixture({ ComponentScripts: ['core/session.js', 'enhanced/config.js'], ...extra });
async function until(predicate, label = 'expected state') {
    const deadline = performance.now() + 3000;
    while (performance.now() < deadline) {
        if (predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 1));
    }
    assert.fail(`boot did not reach ${label}`);
}
const later = () => new Promise(resolve => setTimeout(resolve, 5));

/** The actual emitted plugin.js and validator. Only script transport is simulated. */
function boot(t, { ajax, data = payload(), hostUser, bundle = 'ok', modules, contract = 'real', html = '', storage = {}, idle, expectedConsoleErrors = [], server = 'server-a', fast = false, route = '#!/home', MessageChannel } = {}) {
    const session = { userId: USER_A, serverId: server, token: 'token-a' };
    const calls = [], scripts = [];
    const h = createHarness({ expectedConsoleErrors, url: `http://jellyfin.test/web/index.html${route}`,
        html: `<script plugin="Jellyfin Enhanced" version="1.2.3-build123"></script>${html}`,
        fetch: async address => {
            if (/\/bundle\.js$|\/js\/.*\.js$/.test(new URL(address).pathname)) return new Response(''); // Brought into the browser's cache; the script tag below runs it.
            throw new Error(`Unexpected network request: ${address}`);
        },
        apiClient: {
            serverId: () => session.serverId, getCurrentUserId: () => session.userId, accessToken: () => session.token,
            getCurrentUser: async () => hostUser ? hostUser(session) : ({ Id: session.userId, Policy: { IsAdministrator: false } }),
            ajax: async request => {
                const path = new URL(request.url).pathname;
                calls.push(path);
                if (ajax) return ajax(path, request, session);
                if (path.endsWith('/bootstrap')) return typeof data === 'function' ? data(session) : data;
                throw new Error(`Unexpected endpoint ${path}`);
            }
        } });
    t.after(() => { h.errors.length = 0; h.close(); });
    for (const [key, value] of Object.entries(storage)) h.window.localStorage.setItem(key, value);
    if (MessageChannel) h.window.MessageChannel = MessageChannel;
    h.window.requestIdleCallback = idle ?? (callback => { queueMicrotask(() => callback({ didTimeout: false, timeRemaining: () => 100 })); return 1; });
    if (fast) { const native = h.window.setTimeout.bind(h.window); h.window.setTimeout = callback => native(callback, 0); }
    const append = h.document.head.appendChild.bind(h.document.head);
    h.document.head.appendChild = node => {
        const result = append(node);
        if (node.tagName !== 'SCRIPT') return result;
        scripts.push(node);
        queueMicrotask(() => {
            const path = new URL(node.src).pathname;
            if (path.endsWith('/translations.js')) h.window.JellyfinEnhanced.loadTranslations = async () => ({ greeting: 'Hello' });
            else if (path.endsWith('/contracts/bootstrap.js')) {
                if (contract === 'fail') { node.onerror(new Error('blocked')); return; }
                if (contract === 'real') h.load('contracts/bootstrap.js');
                else h.window.__JE_BOOTSTRAP_CONTRACT__ = contract;
            } else if (path.endsWith('/bundle.js')) {
                if (bundle === 'error') { node.onerror(); return; }
                if (bundle === 'ok') {
                    const list = modules ?? [() => h.load('core/navigation.js'), () => h.load('core/session.js'), () => h.load('enhanced/config.js')];
                    h.window.__JE_BUNDLE_TOTAL = list.length;
                    h.window.__JE_BUNDLE_MODULES = list;
                }
                if (Array.isArray(bundle)) { h.window.__JE_BUNDLE_TOTAL = bundle.length; h.window.__JE_BUNDLE_MODULES = bundle; }
            } else {
                const name = path.split('/js/')[1];
                if (['core/navigation.js', 'core/session.js', 'enhanced/config.js'].includes(name)) h.load(name);
            }
            node.onload?.();
        });
        return result;
    };
    h.load('plugin.js');
    return { ...h, calls, scripts, session, get JE() { return h.window.JellyfinEnhanced; } };
}
const fallbackEndpoints = async (path, _request, session) => {
    if (path.endsWith('/bootstrap')) return payload({ UserId: session.userId });
    if (path.endsWith('/public-config')) return { fromFallback: true };
    if (path.endsWith('/version')) return '9.9.9';
    if (path.endsWith('/private-config') || path === '/Plugins' || path.includes('/user-settings/')) throw new Error('offline');
    if (path.endsWith('/component-scripts.json')) return ['core/navigation.js', 'core/session.js', 'enhanced/config.js'];
    throw new Error(`Unexpected endpoint ${path}`);
};

for (const [label, contract] of [['a blocked validator script', 'fail'], ['a validator with a missing parser', { parseBootstrap: value => value, parseSettingsDocument: value => value }]]) {
    test(`${label} falls back per endpoint and never trusts the bootstrap body`, async t => {
        const h = boot(t, { contract, ajax: fallbackEndpoints });
        await until(() => h.JE.initialized);
        assert.equal(h.JE.pluginConfig.fromFallback, true);
        assert.equal(h.JE.pluginVersion, '9.9.9');
        assert.equal(h.calls.filter(path => path.includes('/user-settings/')).length, 5);
    });
}

test('the validator loads once, versioned, and a failed load is retried rather than cached', async t => {
    const loaded = boot(t, { ajax: fallbackEndpoints });
    await until(() => loaded.JE.initialized);
    assert.equal(loaded.scripts.filter(script => script.src.includes('/contracts/bootstrap.js?v=1.2.3-build123')).length, 1);
    const failed = boot(t, { contract: 'fail', ajax: (path, request, session) => path.endsWith('-document') ? {} : fallbackEndpoints(path, request, session) });
    await until(() => failed.JE.initialized);
    assert.ok(failed.scripts.filter(script => script.src.includes('/contracts/bootstrap.js')).length > 1);
});

for (const [label, hostUser] of [
    ['a host user without a boolean policy', session => ({ Id: session.userId, Policy: {} })],
    ['a host user for someone else', () => ({ Id: USER_B, Policy: { IsAdministrator: true } })],
    ['no host user', async () => { throw new Error('unavailable'); }]
]) {
    test(`${label} rejects the whole bootstrap`, async t => {
        const h = boot(t, { hostUser, ajax: fallbackEndpoints });
        await until(() => h.JE.initialized);
        assert.equal(h.JE.pluginConfig.fromFallback, true);
        assert.equal(h.JE.pluginConfig.SonarrUrl, undefined);
    });
}

test('private config for a host-confirmed non-administrator is rejected before it reaches any global', async t => {
    const h = boot(t, { ajax: async (path, request, session) => path.endsWith('/bootstrap')
        ? payload({ UserId: session.userId, PrivateConfig: { SonarrUrl: 'secret' } }) : fallbackEndpoints(path, request, session) });
    await until(() => h.JE.initialized);
    assert.equal(h.JE.pluginConfig.SonarrUrl, undefined);
    assert.equal(h.JE.pluginConfig.fromFallback, true);
});

for (const [label, mutate] of [
    ['same account on another server', session => { session.serverId = 'server-b'; }],
    ['same account with a new token', session => { session.token = 'token-b'; }]
]) {
    test(`a bootstrap in flight is discarded for ${label}`, async t => {
        const first = deferred();
        let requests = 0;
        const h = boot(t, { ajax: async (path, _request, session) => {
            if (!path.endsWith('/bootstrap')) throw new Error(`Unexpected ${path}`);
            return ++requests === 1 ? first.promise : payload({ UserId: session.userId, PublicConfig: { MaintenanceModeMessage: 'current' } });
        } });
        await until(() => requests === 1);
        mutate(h.session);
        first.resolve(payload({ PublicConfig: { MaintenanceModeMessage: 'stale' } }));
        await until(() => h.JE.initialized);
        assert.equal(h.JE.pluginConfig.MaintenanceModeMessage, 'current');
    });
}

test('prefetched answers from a discarded bootstrap never reach the new session', async t => {
    const first = deferred();
    let requests = 0;
    // The new session's own bootstrap fails, so nothing replaces what the stale one left behind.
    const h = boot(t, { ajax: async (path, request, session) => {
        if (path.endsWith('/bootstrap') && ++requests === 1) return first.promise;
        if (path.endsWith('/bootstrap')) throw new Error('offline');
        return fallbackEndpoints(path, request, session);
    } });
    await until(() => requests === 1);
    h.session.token = 'token-b';
    const stale = payload();
    stale.Prefetched = { ...stale.Prefetched, SeerrStatus: { owner: 'previous session' } };
    first.resolve(stale);
    await until(() => h.JE.initialized);
    assert.equal(h.JE.takePrefetched('SeerrStatus'), undefined);
});

test('a fallback private config answered for the previous session is dropped', async t => {
    const answer = deferred();
    let seen = false;
    const h = boot(t, { contract: 'fail', ajax: async (path, request, session) => {
        if (path.endsWith('/private-config') && !seen) { seen = true; return answer.promise; }
        return fallbackEndpoints(path, request, session);
    } });
    await until(() => seen);
    h.session.userId = USER_B;
    answer.resolve({ SonarrUrl: 'secret' });
    await later();
    assert.equal(h.JE.pluginConfig.SonarrUrl, undefined);
});

test('a logout during component loading keeps none of that user\'s data', async t => {
    const data = payload({ PublicConfig: { TagLookItemOverrides: [] }, UserSettings: { Settings: { QualityTagsEnabled: true } } });
    const h = boot(t, { ajax: async path => path.endsWith('/bootstrap') ? data : path.endsWith('/public-config') ? {} : Promise.reject(new Error(`Unexpected endpoint ${path}`)),
        hostUser: session => ({ Id: session.userId, Policy: { IsAdministrator: true } }),
        modules: [() => { h.load('core/navigation.js'); }, () => { h.load('core/session.js'); }, () => { h.load('enhanced/config.js'); }, () => { h.session.userId = null; }] });
    await until(() => h.JE.initialized);
    assert.deepEqual(plain(h.JE.userConfig.settings), {});
    assert.equal(h.JE.pluginConfig.TagLookItemOverrides, null);
});

test('a server change during component loading reloads for the live session', async t => {
    let bootstraps = 0;
    const h = boot(t, { ajax: async (path, _request, session) => {
        if (path.endsWith('/bootstrap')) { bootstraps++; return payload({ UserId: session.userId, UserSettings: { Settings: { QualityTagsEnabled: session.serverId === 'server-b' } } }); }
        throw new Error(`Unexpected ${path}`);
    }, modules: [() => { h.load('core/navigation.js'); }, () => { h.load('core/session.js'); }, () => { h.load('enhanced/config.js'); }, () => { h.session.serverId = 'server-b'; }] });
    await until(() => h.JE.initialized);
    assert.equal(bootstraps, 2);
    assert.equal(h.JE.currentSettings.qualityTagsEnabled, true);
});

test('with no configuration from either request the boot waits and asks again instead of running on an empty one', async t => {
    let down = true;
    const h = boot(t, { fast: true, expectedConsoleErrors: ['Failed to fetch public config'], ajax: async (path, request, session) => {
        if (path.endsWith('/bootstrap') || (down && path.endsWith('/public-config'))) throw new Error('502 Bad Gateway');
        return fallbackEndpoints(path, request, session);
    } });
    const configAsks = () => h.calls.filter(path => path.endsWith('/public-config')).length;
    await until(() => configAsks() >= 3 || h.JE.initialized, 'a second attempt');
    assert.equal(h.JE.initialized, undefined, 'no feature starts on an unknown configuration');
    down = false;
    await until(() => h.JE.initialized);
    assert.equal(h.JE.pluginConfig.fromFallback, true);
});

test('stale credentials stop the retry loop and release the splash screen', async t => {
    let hidden = 0;
    const h = boot(t, { fast: true, storage: { jellyfin_credentials: JSON.stringify({ Servers: [{ Id: 'other-server' }] }) },
        ajax: async path => path.endsWith('/public-config') ? {} : Promise.reject(new Error('unused')) });
    h.JE.hideSplashScreen = () => { hidden++; };
    await until(() => hidden > 0, 'splash release');
    assert.equal(hidden, 1);
    assert.equal(h.calls.includes('/JellyfinEnhanced/bootstrap'), false);
});

test('modules run in order; one that throws is reported and the run continues', async t => {
    const ran = [];
    const h = boot(t, { expectedConsoleErrors: ["Module 'core/session.js' threw"], data: payload({ ComponentScripts: ['one.js', 'core/session.js', 'enhanced/config.js'] }),
        modules: [() => { ran.push(1); h.load('core/navigation.js'); }, () => { ran.push(2); h.load('core/session.js'); throw new Error('load-time failure'); }, () => { ran.push(3); h.load('enhanced/config.js'); }] });
    await until(() => h.JE.initialized);
    assert.deepEqual(ran, [1, 2, 3]);
    assert.equal(h.window.__JE_BUNDLE_PROGRESS, 3);
    assert.equal(h.window.__JE_BUNDLE_MODULES, undefined);
    await later();
    assert.ok(h.errors.some(error => /load-time failure/.test(error?.message ?? error)), 'the failure still surfaces as an uncaught error');
});

for (const [label, bundle] of [['a non-function entry', [() => {}, 'not-a-module']], ['an empty list', []]]) {
    test(`${label} is a malformed bundle and falls back to ordered files`, async t => {
        const h = boot(t, { bundle });
        await until(() => h.JE.initialized);
        const files = h.scripts.filter(script => /core\/session\.js|enhanced\/config\.js/.test(script.src));
        assert.equal(files.length, 2);
        assert.ok(files.every(script => script.async === false));
    });
}

test('the bundle waits for idle time and slices yield once the idle period is spent', async t => {
    const idleCalls = [];
    const ran = [];
    let idleLeft = 100;
    const idle = (callback, options) => { idleCalls.push({ callback, options }); return idleCalls.length; };
    const h = boot(t, { idle, modules: [() => { ran.push(1); idleLeft = 0; h.load('core/navigation.js'); }, () => { ran.push(2); h.load('core/session.js'); }, () => { ran.push(3); h.load('enhanced/config.js'); }] });
    // The loader's clock stands still, so only the idle period ends a slice. On the wall clock a loaded machine can
    // spend the 10 ms run budget inside one module; the slice then waits for an idle callback this test never gives.
    h.window.performance.now = () => 0;
    const release = () => idleCalls.shift().callback({ didTimeout: false, timeRemaining: () => idleLeft });
    await until(() => idleCalls.length === 1, 'the idle wait before the bundle');
    assert.equal(h.scripts.some(script => script.src.includes('/bundle.js')), false, 'nothing is fetched before idle');
    assert.equal(idleCalls[0].options.timeout, 100);
    release();
    await until(() => h.scripts.some(script => script.src.includes('/bundle.js')) && idleCalls.length === 1, 'the idle wait before modules');
    assert.equal(h.scripts.find(script => script.src.includes('/bundle.js')).getAttribute('fetchpriority'), 'low');
    assert.deepEqual(ran, []);
    release();
    await until(() => ran.length === 1 && idleCalls.length === 1, 'the slice boundary');
    assert.deepEqual(ran, [1]);
    idleLeft = 100;
    release();
    await until(() => h.JE.initialized);
    assert.deepEqual(ran, [1, 2, 3]);
});

test('on a device that is never idle, the modules wait for idle time three times at most', async t => {
    // A phone drawing its first view: every wait runs out after its 100 ms, and each module spends a whole slice.
    let clock = 0, waits = 0, h;
    const ran = [], files = { 0: 'core/navigation.js', 1: 'core/session.js', 19: 'enhanced/config.js' };
    const idle = (callback, { timeout }) => { waits++; queueMicrotask(() => { clock += timeout; callback({ didTimeout: true, timeRemaining: () => 0 }); }); return waits; };
    const modules = Array.from({ length: 20 }, (_, index) => () => { if (!index) waits = 1; ran.push(index); clock += 10; if (files[index]) h.load(files[index]); });
    h = boot(t, { idle, modules });
    h.window.performance.now = () => clock;
    await until(() => h.JE.initialized);
    assert.deepEqual(ran, modules.map((_, index) => index), 'all of them, in order');
    assert.equal(waits, 3);
});

const turns = async count => { for (let i = 0; i < count; i++) await later(); };
/** jsdom has none. */
class MessageChannel {
    port1 = {};
    port2 = { postMessage: data => { setTimeout(() => this.port1.onmessage({ data }), 0); } };
}
/** A page whose first view is still to come, on a device with no time left over: only a wait with a limit ends. */
function busyPage(t, { route = '#/home', data } = {}) {
    const ran = [], started = [];
    const idle = (callback, options) => { if (options?.timeout) queueMicrotask(() => callback({ didTimeout: true, timeRemaining: () => 0 })); return 1; };
    const h = boot(t, { idle, data, html: '<main></main>', route, MessageChannel, modules: [
        () => { ran.push('navigation'); h.load('core/navigation.js'); }, () => { ran.push('session'); h.load('core/session.js'); }, () => { ran.push('config'); h.load('enhanced/config.js'); },
        () => { ran.push('features'); h.JE.themer = { init: () => started.push('themer') }; h.JE.initializeEnhancedScript = () => started.push('enhanced'); }
    ] });
    const show = name => { const card = h.document.createElement('div'); card.className = name; h.document.querySelector('main').append(card); };
    const bundleCame = async () => { await until(() => h.scripts.some(script => script.src.includes('/bundle.js')), 'the bundle'); await turns(40); };
    return { h, ran, started, show, bundleCame };
}

for (const [route, first, other] of [['#/home', 'card', 'itemName'], ['#/movies?topParentId=a', 'card', 'itemName'], ['#/details?id=a', 'itemName', 'card']]) {
    test(`nothing of JE runs between the sign-in and the first ${first} on ${route}, unless the browser has time left over`, async t => {
        const { h, ran, started, show, bundleCame } = busyPage(t, { route });
        await bundleCame();
        show(other);
        await turns(10);
        assert.deepEqual([...ran, ...started], [], 'the page is not there yet');
        show(first);
        await until(() => h.JE.initialized);
        assert.deepEqual([...ran, ...started], ['navigation', 'session', 'config', 'features', 'themer', 'enhanced'], 'then all of it, in order');
        assert.equal(h.JE.loader.firstView(), null, 'and nothing waits for the view any more');
    });
}

test('a page on which no poster comes gets JE after three seconds', async t => {
    const { h, ran, bundleCame } = busyPage(t);
    const started = Date.now();
    await bundleCame();
    assert.deepEqual(ran, []);
    await new Promise(resolve => setTimeout(resolve, 3000 - (Date.now() - started)));
    await until(() => h.JE.initialized);
    assert.equal(ran.length, 4);
});

const guarding = list => ({ data: payload({ PublicConfig: { SpoilerBlurEnabled: true }, Prefetched: { SpoilerBlurSeries: list } }) });
for (const [label, options, waits] of [
    ['a user with hidden titles', { data: payload({ PublicConfig: { HiddenContentEnabled: true }, UserSettings: { HiddenContent: { Items: { a: { ItemId: 'a' } } } } }) }, false],
    ['a user who hides nothing', { data: payload({ PublicConfig: { HiddenContentEnabled: true }, UserSettings: { HiddenContent: { Items: {} } } }) }, true],
    ['a user who guards a series', guarding({ Series: { a: { SeriesId: 'a' } } }), false],
    ['a user who guards a film', guarding({ Movies: { a: { MovieId: 'a' } } }), false],
    ['a user whose guarded titles could not be read', guarding(null), false],
    ['a user who guards nothing', guarding({ Series: {} }), true],
    ['a page that shows no posters', { route: '#/search' }, false]
]) {
    test(`${label}: JE ${waits ? 'waits for the first posters' : 'does not wait for posters, and its features start in one go'}`, async t => {
        const { h, ran, started, show, bundleCame } = busyPage(t, options);
        await bundleCame();
        assert.equal(ran.length, waits ? 0 : 4);
        if (waits) show('card');
        else assert.deepEqual(started, ['themer', 'enhanced'], 'without a poster on the page');
        await until(() => h.JE.initialized);
    });
}

test('a user change between two feature starts: the ones still to come go by the settings of whoever is there', async t => {
    const started = [], idle = callback => { queueMicrotask(() => callback({ didTimeout: false, timeRemaining: () => 0 })); return 1; };
    const h = boot(t, { idle, html: '<main></main>', route: '#/home', MessageChannel, data: payload({ UserSettings: { Settings: { QualityTagsEnabled: true, GenreTagsEnabled: true } } }), modules: [
        () => { for (const file of ['core/navigation.js', 'core/session.js', 'enhanced/config.js']) h.load(file); },
        () => {
            h.JE.initializeQualityTags = () => { started.push('quality'); h.JE.currentSettings = { genreTagsEnabled: false }; };
            h.JE.initializeGenreTags = () => started.push('genre');
        }
    ] });
    await until(() => h.JE.initialized);
    assert.deepEqual(started, ['quality']);
});

test('without a view to wait for, no frame comes between the features that start', async t => {
    const order = [];
    const h = boot(t, { MessageChannel, route: '#/search', modules: [
        () => { for (const file of ['core/navigation.js', 'core/session.js', 'enhanced/config.js']) h.load(file); },
        () => {
            h.JE.initializeEnhancedScript = () => { order.push('first'); setTimeout(() => order.push('a turn'), 0); h.window.performance.now = () => 1e6; };
            h.JE.initializePauseScreen = () => order.push('second');
        }
    ] });
    await until(() => h.JE.initialized && order.includes('a turn'));
    assert.deepEqual(order, ['first', 'second', 'a turn']);
});

test('in the time left over, JE runs beside the first view: slices of modules and of feature starts, each in its own idle time', async t => {
    const order = [];
    let left = 0, waits = null;
    const idle = (callback, options) => { queueMicrotask(() => { left = 100; if (!options?.timeout) order.push('idle'); callback({ didTimeout: false, timeRemaining: () => left }); }); return 1; };
    const step = name => () => { order.push(name); left = 0; };
    const h = boot(t, { idle, html: '<main></main>', route: '#/home', MessageChannel, modules: [
        () => { waits = h.JE.loader.starting(); step('core')(); for (const file of ['core/navigation.js', 'core/session.js', 'enhanced/config.js']) h.load(file); },
        () => { step('features')(); h.JE.initializeEnhancedScript = () => { step('enhanced')(); h.JE.loader.starting().then(() => order.push('all started')); }; h.JE.initializePauseScreen = step('pause screen'); }
    ] });
    await until(() => h.JE.initialized);
    assert.deepEqual(order.slice(0, 8), ['idle', 'core', 'idle', 'features', 'idle', 'enhanced', 'idle', 'pause screen'], 'one slice per idle time');
    assert.ok(order.indexOf('all started') > order.indexOf('pause screen'), 'who waits for all of them is told after the last');
    assert.ok(waits, 'a module can wait for them, too: a frame may come between two slices, and the header\'s buttons appear together');
    await waits;
    assert.equal(h.JE.loader.starting(), null);
    assert.equal(h.document.querySelector('.card'), null, 'without waiting for a poster');
});

test('what the features have added is laid out in the slice of the last of them, not in the next frame, which has the tags to place', async t => {
    const order = [];
    const h = boot(t, { html: '<main><div class="card"></div></main>', route: '#/home', MessageChannel, modules: [
        () => { for (const file of ['core/navigation.js', 'core/session.js', 'enhanced/config.js']) h.load(file); },
        () => { h.JE.initializePauseScreen = () => { order.push('last feature'); h.window.requestAnimationFrame(() => { order.push('frame'); }); setTimeout(() => { order.push('next task'); }); }; }
    ] });
    h.document.body.getBoundingClientRect = () => { order.push('laid out'); return {}; };
    await until(() => h.JE.initialized && order.includes('frame'));
    assert.deepEqual(order, ['last feature', 'laid out', 'next task', 'frame']);
});

test('prefetched answers go out once, to the session that received them, while fresh', async t => {
    const data = payload();
    data.Prefetched = { ...data.Prefetched, SeerrStatus: { active: true }, SeerrUserStatus: { allowed: true }, ActiveStreamSessions: [{ Id: 'a' }] };
    const h = boot(t, { data });
    await until(() => h.JE.initialized);
    assert.deepEqual(plain(h.JE.takePrefetched('SeerrStatus')), { active: true });
    assert.equal(h.JE.takePrefetched('SeerrStatus'), undefined);
    assert.equal(h.JE.takePrefetched('Unknown'), undefined);
    assert.equal(h.JE.takePrefetched('ActiveStreamSessions', -1), undefined);
    h.session.token = 'token-b';
    assert.equal(h.JE.takePrefetched('SeerrUserStatus'), undefined, 'another session');
});

test('key conversion keeps stored data as data', async t => {
    const h = boot(t);
    await until(() => h.JE.initialized);
    const parse = h.window.JSON.parse;
    const value = h.JE.toCamelCase(parse('{"__proto__":{"Polluted":true},"KeyOne":{"Inner":[{"Kept":1}]}}'));
    assert.equal(value.polluted, undefined);
    assert.ok(Object.keys(value).includes('__proto__'));
    assert.deepEqual(plain(value.keyOne), { inner: [{ Kept: 1 }] });
    assert.deepEqual(plain(h.JE.toPascalCase({ keyOne: { inner: 1 } })), { KeyOne: { Inner: 1 } });
    assert.equal(h.JE.toCamelCase(null), null);
});

test('the namespace exists before the host client and serves the same local routes', async t => {
    const h = boot(t);
    const { JE } = h;
    await until(() => JE.initialized);
    assert.equal(h.window.JellyfinEnhanced, JE);
    assert.ok(JE.cdn.selfhst('svg/x.svg').endsWith('/JellyfinEnhanced/cdn/selfhst/svg/x.svg'));
    assert.ok(JE.cdn.flagPng('AU').endsWith('/JellyfinEnhanced/cdn/flagcdn/w20/au.png'));
    assert.ok(JE.cdn.flagSvg('AU').endsWith('/JellyfinEnhanced/cdn/flag-icons/flags/4x3/au.svg'));
    assert.ok(JE.cdn.url('x', '//a/b').endsWith('/JellyfinEnhanced/cdn/x/a/b'));
    assert.ok(JE.cdn.font('sym.woff2').endsWith('/JellyfinEnhanced/fonts/sym.woff2?v=1.2.3-build123'));
    assert.equal(JE.icon('x'), '{{ICON_PENDING:x}}');
    assert.equal(JE.escapeHtml(`<a&"'>`), '&lt;a&amp;&quot;&#039;&gt;');
    assert.equal(JE.escapeHtml(null), '');
});

test('the cache manager saves once per dirty mark and survives a failing callback', async t => {
    const h = boot(t, { expectedConsoleErrors: ['Cache save error:'] });
    await until(() => h.JE.initialized);
    const saved = [];
    const manager = h.JE._cacheManager;
    const callback = () => saved.push('ok');
    manager.register(() => { throw new Error('quota'); });
    manager.register(callback);
    manager.forceSave();
    assert.deepEqual(saved, ['ok']);
    manager.unregister(callback);
    manager.forceSave();
    assert.deepEqual(saved, ['ok']);
    manager.markDirty();
    assert.equal(manager.dirty, true);
});

const translator = (t, scope) => {
    const h = boot(t);
    Object.assign(h.JE, scope);
    return { t: h.JE.t, h };
};
const en = JSON.parse(readFileSync(new URL('../../../Jellyfin.Plugin.JellyfinEnhanced/js/locales/en.json', import.meta.url), 'utf8'));

test('emitted JE.t: plural forms, placeholders and icons', t => {
    const { t: tr, h } = translator(t, { translations: en, translationsLang: 'en' });
    assert.equal(tr('panel_media_tags_badge_window_added', { days: 1 }), 'within 1 day of being added');
    assert.equal(tr('panel_media_tags_badge_window_added', { days: 14 }), 'within 14 days of being added');
    assert.equal(tr('language_tags_count_tooltip', { count: 1 }), '1 audio language');
    assert.equal(tr('language_tags_count_tooltip', { count: 3 }), '3 audio languages');
    assert.equal(tr('missing_key'), 'missing_key');
    h.JE.translations = { named: 'Rule: {rule}', two: '{a} and {a}', tok: 'x {{icon:starFilled}}' };
    assert.equal(tr('named', { rule: 'Cost $& more $$ and $1' }), 'Rule: Cost $& more $$ and $1');
    assert.equal(tr('two', { a: "$'" }), "$' and $'");
    assert.equal(tr('tok'), 'x {{icon:starFilled}}', 'the placeholder stays until icons load');
    h.JE.IconName = { STAR_FILLED: 'star' };
    assert.equal(tr('tok'), 'x {{icon:starFilled}}', 'and until the icon system is ready');
    h.JE.icon = name => `<i>${name}</i>`;
    assert.equal(tr('tok'), 'x <i>star</i>');
    assert.equal(tr('named', null), 'Rule: {rule}');
});

test('emitted JE.t: a locale keeps its own language for every count', t => {
    const { t: tr } = translator(t, { translationsLang: 'ru', translationsFromEnglish: new Set(['k_one']), translations: { k: 'база {count}', k_one: '{count} English', k_few: '{count} мало', k_other: '{count} много' } });
    assert.equal(tr('k', { count: 3 }), '3 мало');
    assert.equal(tr('k', { count: 21 }), '21 база'.replace('база', 'много'));
});

test('feature initializers run in order and only when enabled', async t => {
    const stage = ['PluginRevisions', 'EnhancedScript', 'ElsewhereScript', 'JellyseerrScript', 'PauseScreen', 'Bookmarks', 'QualityTags', 'GenreTags', 'RatingTags', 'AgeRatingTags', 'StatusTags', 'AwardsTags', 'CustomTags', 'TagStyles', 'UserReviewTags',
        'ArrLinksScript', 'ArrTagLinksScript', 'SeerrDetailLinkScript', 'LetterboxdLinksScript', 'ReviewsScript', 'AwardsScript', 'DoesTheDogDieScript', 'MdblistRatingsScript', 'LanguageTags', 'LogoTags', 'PeopleTags', 'OsdRating', 'PlaybackRatingBadge', 'HiddenContent',
        'ColoredRatings', 'ThemeSelector', 'ActivityIcons', 'PluginIcons', 'DownloadsPage', 'CalendarPage', 'HiddenContentPage'];
    const flags = ['ElsewhereEnabled', 'JellyseerrEnabled', 'JellyseerrShowSearchResults', 'JellyseerrShowReportButton', 'TagStyleWebActive', 'ShowUserReviews', 'ShowUserRatingOnPosters', 'ArrLinksEnabled', 'ArrTagsShowAsLinks', 'JellyseerrShowDetailPageLink', 'LetterboxdEnabled', 'ShowAwards', 'DoesTheDogDieEnabled', 'MdblistRatingsEnabled', 'MdblistRatingsShowOnItemDetails', 'ShowPlaybackRatingBadge', 'HiddenContentEnabled', 'SpoilerBlurEnabled', 'ColoredRatingsEnabled', 'ThemeSelectorEnabled', 'ColoredActivityIconsEnabled', 'PluginIconsEnabled', 'ActiveStreamsEnabled', 'DownloadsPageEnabled', 'CalendarPageEnabled'];
    const settings = ['QualityTagsEnabled', 'GenreTagsEnabled', 'RatingTagsEnabled', 'AgeRatingTagsEnabled', 'StatusTagsEnabled', 'AwardsTagsEnabled', 'CustomTagsEnabled', 'LanguageTagsEnabled', 'LogoTagsEnabled', 'PeopleTagsEnabled'];
    const run = async (t, on) => {
        const initialized = [];
        const value = list => Object.fromEntries(list.map(name => [name, on]));
        const h = boot(t, { data: payload({ PublicConfig: { ...value(flags), ...value(settings) }, UserSettings: { Settings: value(settings) } }), modules: [
            () => h.load('core/navigation.js'), () => h.load('core/session.js'), () => h.load('enhanced/config.js'), () => {
                for (const name of stage) h.JE[`initialize${name}`] = () => initialized.push(name);
                h.JE.tagPipeline = { initialize: () => initialized.push('tagPipeline') };
                h.JE.spoilerBlur = { init: () => initialized.push('spoilerBlur') };
                h.JE.activeStreams = { initialize: () => initialized.push('activeStreams') };
                h.JE.jellyseerrIssueReporter = { initialize: () => initialized.push('issueReporter') };
                h.JE.themer = { init: () => initialized.push('themer') };
            }] });
        await until(() => h.JE.initialized);
        return initialized;
    };
    // (UserReviewTags: the rating tags start them.)
    assert.deepEqual(await run(t, true), ['themer', 'PluginRevisions', 'EnhancedScript', 'ElsewhereScript', 'JellyseerrScript', 'issueReporter', 'PauseScreen', 'Bookmarks', 'QualityTags', 'GenreTags', 'RatingTags', 'AgeRatingTags', 'StatusTags', 'AwardsTags', 'CustomTags', 'TagStyles',
        'ArrLinksScript', 'ArrTagLinksScript', 'SeerrDetailLinkScript', 'LetterboxdLinksScript', 'ReviewsScript', 'AwardsScript', 'DoesTheDogDieScript', 'MdblistRatingsScript', 'LanguageTags', 'LogoTags', 'PeopleTags', 'tagPipeline', 'OsdRating', 'PlaybackRatingBadge', 'HiddenContent', 'spoilerBlur',
        'ColoredRatings', 'ThemeSelector', 'ActivityIcons', 'PluginIcons', 'activeStreams', 'DownloadsPage', 'CalendarPage', 'HiddenContentPage']);
    assert.deepEqual(await run(t, false), ['themer', 'PluginRevisions', 'EnhancedScript', 'PauseScreen', 'Bookmarks', 'tagPipeline', 'OsdRating']);
});

// replaceChildren() is Chrome 86+; older Tizen and webOS TVs lack it, and jellyfin-web's core-js adds no DOM methods.
test('plugin.js gives engines without replaceChildren one before any module loads, and keeps a native one', t => {
  const h = createHarness({ html: '<script plugin="Jellyfin Enhanced" version="1.0.0-test"></script>', apiClient: { getCurrentUserId: () => null, ajax: async () => ({}) } });
  t.after(() => h.close());
  const { Element, Document, DocumentFragment } = h.window;
  const native = Document.prototype.replaceChildren;
  delete Element.prototype.replaceChildren;
  delete DocumentFragment.prototype.replaceChildren;
  h.load('plugin.js');
  const box = h.document.createElement('div');
  box.innerHTML = '<i></i><b></b>';
  box.replaceChildren('text', h.document.createElement('span'));
  assert.equal(box.innerHTML, 'text<span></span>');
  const fragment = h.document.createDocumentFragment();
  fragment.append('x');
  fragment.replaceChildren();
  assert.equal(fragment.childNodes.length, 0);
  assert.equal(Document.prototype.replaceChildren, native);
});
