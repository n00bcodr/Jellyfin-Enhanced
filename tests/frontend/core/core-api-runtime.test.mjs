import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred, jsonResponse, plain } from '../helpers/harness.mjs';
import { advance, settle } from '../helpers/runtime/clock.mjs';

const flush = () => new Promise(resolve => setImmediate(resolve));
function setup(t, options = {}) {
    const h = createHarness(options); t.after(() => h.close());
    for (const file of ['navigation', 'session', 'api-client']) h.load(`core/${file}.js`);
    h.api = h.JE.core.api; h.manager = h.api.manager;
    Object.assign(h.manager.CONFIG.retry, { baseDelayMs: 0, jitterFactor: 0 });
    return h;
}
function transport() {
    const calls = [];
    return { calls, fetch(url, options) { const pending = deferred(); calls.push({ url, options, ...pending }); return pending.promise; } };
}
function finish(call, data = {}) { call.resolve(jsonResponse(data)); }

test('API and legacy alias share one manager, including repeated installation', t => {
    const h = setup(t), original = h.api;
    h.load('jellyseerr/request-manager.js'); h.load('core/api-client.js');
    assert.equal(h.JE.core.api, original); assert.equal(h.JE.requestManager, h.manager);
});

for (const call of ['fetch', 'jf']) test(`dedup subscribers cancel independently and an already-aborted joiner sends nothing (${call})`, async t => {
    const wire = transport(), h = setup(t, wire), a = new h.window.AbortController(), b = new h.window.AbortController();
    const first = h.api[call]('/shared', { signal: a.signal });
    const second = h.api[call]('/shared', { signal: b.signal });
    assert.equal(wire.calls.length, 1);
    const rejected = assert.rejects(first, { name: 'AbortError' }); a.abort(); await rejected;
    assert.equal(wire.calls[0].options.signal.aborted, false);
    await assert.rejects(h.api[call]('/shared', { signal: a.signal }), { name: 'AbortError' });
    finish(wire.calls[0], { ok: true }); assert.equal((await second).ok, true);
});

test('last subscriber departure aborts transport and synchronous replacement never joins it', async t => {
    const wire = transport(), h = setup(t, wire), ctl = new h.window.AbortController();
    const old = h.api.fetch('/shared', { signal: ctl.signal });
    const rejected = assert.rejects(old, { name: 'AbortError' }); ctl.abort();
    const fresh = h.api.fetch('/shared');
    assert.equal(wire.calls.length, 2); assert.equal(wire.calls[0].options.signal.aborted, true);
    finish(wire.calls[0], { old: true }); finish(wire.calls[1], { fresh: true });
    await rejected; assert.equal((await fresh).fresh, true);
});

test('one dedup timeout does not change another subscriber deadline', async t => {
    const wire = transport(), h = setup(t, wire);
    const short = h.api.fetch('/shared', { timeoutMs: 5 });
    const long = h.api.fetch('/shared');
    await assert.rejects(short, { name: 'TimeoutError' });
    assert.equal(wire.calls.length, 1); assert.equal(wire.calls[0].options.signal.aborted, false);
    finish(wire.calls[0], { ok: true }); assert.equal((await long).ok, true);
});

test('timeout includes time in the queue and leaves capacity available', async t => {
    const wire = transport(), h = setup(t, wire); h.manager.CONFIG.concurrency.maxConcurrent = 1;
    const first = h.api.fetch('/first');
    await assert.rejects(h.api.fetch('/expired', { timeoutMs: 5 }), { name: 'TimeoutError' });
    assert.equal(wire.calls.length, 1); finish(wire.calls[0]); await first;
    const next = h.api.fetch('/next'); assert.equal(wire.calls.length, 2); finish(wire.calls[1]); await next;
});

for (const clear of ['clearCache', 'clearCacheMatching']) test(`${clear} prevents pending writes and dedup joins across the clear`, async t => {
    const wire = transport(), h = setup(t, wire);
    const old = h.api.fetch('/old', { cacheKey: 'shared' });
    h.manager[clear]('shared');
    const fresh = h.api.fetch('/fresh', { cacheKey: 'shared' });
    assert.equal(wire.calls.length, 2);
    finish(wire.calls[1], { generation: 2 }); await fresh;
    finish(wire.calls[0], { generation: 1 }); await old;
    assert.equal(h.manager.getCached('shared').generation, 2);
});

test('a cache clear during queueing also blocks the queued old generation from writing', async t => {
    const wire = transport(), h = setup(t, wire); h.manager.CONFIG.concurrency.maxConcurrent = 1;
    const first = h.api.fetch('/block'); const queued = h.api.fetch('/queued', { cacheKey: 'queued' });
    h.manager.clearCache(); finish(wire.calls[0]); await first; await flush();
    finish(wire.calls[1], { old: true }); await queued; assert.equal(h.manager.getCached('queued'), null);
});

test('false and zero cached payloads are hits', async t => {
    let calls = 0; const h = setup(t, { fetch: async () => { calls++; return jsonResponse(false); } });
    h.manager.setCache('false', false); h.manager.setCache('zero', 0);
    assert.equal(await h.api.fetch('/x', { cacheKey: 'false' }), false);
    assert.equal(await h.api.fetch('/x', { cacheKey: 'zero' }), 0); assert.equal(calls, 0);
});

for (const transition of ['user', 'server', 'client', 'base', 'logout-return']) test(`${transition} transition rejects old responses and clears cached state`, async t => {
    let user = 'a', server = 'one', base = 'http://jellyfin.test/base';
    const wire = transport();
    const h = setup(t, { fetch: wire.fetch, apiClient: { getCurrentUserId: () => user, serverId: () => server, getUrl: path => base + path } });
    h.manager.setCache('private', { owner: 'a' });
    const old = h.api.jf('/old'); const rejected = assert.rejects(old, { name: 'AbortError' });
    if (transition === 'user') user = 'b';
    if (transition === 'server') server = 'two';
    if (transition === 'client') h.window.ApiClient = { ...h.window.ApiClient };
    if (transition === 'base') base = 'http://different.test/new-base';
    if (transition === 'logout-return') {
        h.window.ApiClient.setAuthenticationInfo = undefined;
        user = null; h.JE.session.checkNow('logout'); user = 'a';
    }
    const fresh = h.api.jf('/fresh');
    await rejected; assert.equal(h.manager.getCached('private'), null);
    finish(wire.calls[0], { secret: true }); finish(wire.calls[1], { fresh: true });
    assert.equal((await fresh).fresh, true);
    assert.equal(wire.calls[1].url, base + '/fresh');
});

test('identity changes during body parsing reject before delivering or caching payloads', async t => {
    let user = 'a'; const body = deferred();
    const h = setup(t, { apiClient: { getCurrentUserId: () => user }, fetch: async () => ({ ok: true, status: 200, text: () => body.promise }) });
    const pending = h.api.fetch('/private', { cacheKey: 'private' });
    const rejected = assert.rejects(pending, { name: 'AbortError' }); await flush();
    user = 'b'; body.resolve('{"secret":true}'); await rejected; assert.equal(h.manager.getCached('private'), null);
});

test('user switch cancels queued mutations and running requests', async t => {
    let user = 'a', token = 'a-token'; const wire = transport();
    const h = setup(t, { fetch: wire.fetch, apiClient: { getCurrentUserId: () => user, accessToken: () => token,
        setAuthenticationInfo(nextToken, nextUser) { token = nextToken; user = nextUser; } } });
    h.manager.CONFIG.concurrency.maxConcurrent = 1;
    const running = assert.rejects(h.api.fetch('/running'), { name: 'AbortError' });
    const queued = assert.rejects(h.api.fetch('/write', { method: 'POST' }), { name: 'AbortError' });
    h.window.ApiClient.setAuthenticationInfo('b-token', 'b');
    await Promise.all([running, queued]); assert.equal(wire.calls.length, 1);
    assert.equal(wire.calls[0].options.headers.Authorization, 'MediaBrowser Token="a-token"');
    finish(wire.calls[0]);
});

test('no retry may send old-user work after a silent identity change', async t => {
    let user = 'a', calls = 0;
    const h = setup(t, { apiClient: { getCurrentUserId: () => user }, fetch: async () => {
        calls++; user = 'b'; return jsonResponse({}, 503);
    } });
    await assert.rejects(h.api.fetch('/retry'), { name: 'AbortError' }); assert.equal(calls, 1);
});

test('a sign-in ends the running read and drops the waiting write before either can reach the next account', async t => {
    const wire = transport(), identity = { user: 'a', token: 'a-token' };
    const h = setup(t, { ...wire, apiClient: { getCurrentUserId: () => identity.user, accessToken: () => identity.token,
        setAuthenticationInfo(token, user) { Object.assign(identity, { token, user }); } } });
    const tokenOf = call => /Token="([^"]*)"/.exec(new Headers(call.options.headers).get('authorization'))?.[1];
    h.manager.CONFIG.concurrency.maxConcurrent = 1;
    const settled = [];
    const read = h.api.jf('/private', { cacheKey: 'private' }).then(() => settled.push('read shown'), error => settled.push(`read ${error.name}`));
    const write = h.api.jf('/write', { method: 'POST', body: { saved: true } }).then(() => settled.push('write done'), error => settled.push(`write ${error.name}`));
    await flush();
    assert.deepEqual(wire.calls.map(tokenOf), ['a-token'], 'the write waits for the only slot');
    h.window.ApiClient.setAuthenticationInfo('b-token', 'b');
    assert.equal(wire.calls[0].options.signal.aborted, true, 'the running read is ended, not only ignored');
    await Promise.all([read, write]);
    assert.deepEqual(settled.sort(), ['read AbortError', 'write AbortError']);
    finish(wire.calls[0], { owner: 'a' });
    const fresh = h.api.jf('/fresh'); await flush();
    assert.deepEqual(wire.calls.map(tokenOf), ['a-token', 'b-token'], 'the write was never sent');
    finish(wire.calls[1], { owner: 'b' });
    assert.deepEqual(plain(await fresh), { owner: 'b' });
    assert.equal(h.manager.getCached('private'), null);
});
test('retry backoff is abortable on a credential change', async t => {
    let user = 'a', calls = 0;
    const h = setup(t, { apiClient: { getCurrentUserId: () => user }, fetch: async () => { calls++; return jsonResponse({}, 503); } });
    h.manager.CONFIG.retry.baseDelayMs = 1000;
    const pending = h.api.fetch('/retry'), rejected = assert.rejects(pending, { name: 'AbortError' }); await flush();
    user = 'b'; h.JE.session.checkNow('switch'); await rejected; assert.equal(calls, 1);
});

test('mutation network uncertainty never triggers automatic replay', async t => {
    let calls = 0; const h = setup(t, { fetch: async () => { calls++; throw new Error('connection lost after send'); } });
    await assert.rejects(h.api.plugin('/request', { method: 'POST', body: { id: 1 } }), { name: 'MutationUncertainError' });
    assert.equal(calls, 1);
});

test('mutation HTTP failures preserve structured errors without replay', async t => {
    let calls = 0; const h = setup(t, { fetch: async () => { calls++; return jsonResponse({ message: 'quota' }, 503); } });
    await assert.rejects(h.api.fetch('/write', { method: 'POST' }), error => error.status === 503 && error.responseJSON.message === 'quota');
    assert.equal(calls, 1);
});

test('an explicitly replay-safe mutation can retry, while skipRetry always wins', async t => {
    let calls = 0; const h = setup(t, { fetch: async () => ++calls % 2 ? jsonResponse({}, 503) : jsonResponse({ ok: true }) });
    assert.equal((await h.api.fetch('/write', { method: 'POST', retrySafe: true })).ok, true); assert.equal(calls, 2);
    await assert.rejects(h.api.fetch('/write', { method: 'POST', retrySafe: true, skipRetry: true })); assert.equal(calls, 3);
});

test('a read the server has repeated itself is not sent again; any other failure is, once', async t => {
    for (const [body, sent] of [[{ error: true, code: 'UpstreamError', repeated: true }, 1], [{ error: true, code: 'unreachable' }, 2], [null, 2]]) {
        let calls = 0; const h = setup(t, { fetch: async () => { calls++; return jsonResponse(body, 503); } });
        await assert.rejects(h.api.fetch('/JellyfinEnhanced/jellyseerr/movie/603'), error => error.status === 503 && error.responseJSON?.code === body?.code);
        assert.equal(calls, sent, JSON.stringify(body));
        await assert.rejects(h.manager.fetchWithRetry('/JellyfinEnhanced/jellyseerr/movie/604', {}));
        assert.equal(calls, 2 * sent, JSON.stringify(body));
    }
});

test('retry limit and network-after-HTTP failures are bounded', async t => {
    let calls = 0; const h = setup(t, { fetch: async () => { calls++; if (calls === 1) return jsonResponse({}, 503); throw new Error('offline'); } });
    h.manager.CONFIG.retry.maxAttempts = 3;
    await assert.rejects(h.api.fetch('/retry'), /offline/); assert.equal(calls, 3);
});

test('retry budget aborts a transport that never settles', async t => {
    const wire = transport(), h = setup(t, wire); h.manager.CONFIG.retry.timeoutBudgetMs = 5;
    // The API's clock stands still, so only the budget's own timer can end the attempt. On the wall clock a
    // descheduled process can spend the 5 ms before the first attempt, which then fails as "Time budget exceeded".
    h.window.performance.now = () => 0;
    await assert.rejects(h.api.fetch('/hang'), { name: 'TimeoutError' });
    assert.equal(wire.calls.length, 1); assert.equal(wire.calls[0].options.signal.aborted, true); finish(wire.calls[0]);
});

test('running out of time is a failure of its own, never a cancellation: not retried, and unknown for a write', async t => {
    // As a browser does: fetch rejects with whatever its signal was aborted with.
    const sent = [];
    const h = setup(t, { fetch: (url, { signal, method }) => { sent.push(method || 'GET'); return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))); } });
    h.window.performance.now = () => 0;
    h.manager.CONFIG.retry.timeoutBudgetMs = 5;
    await assert.rejects(h.api.fetch('/budget'), { name: 'TimeoutError' });
    await assert.rejects(h.api.plugin('/deadline', { timeoutMs: 1 }), { name: 'TimeoutError' });
    assert.deepEqual(sent, ['GET', 'GET'], 'the time is spent: no second attempt');
    for (const timeoutMs of [undefined, 1]) await assert.rejects(h.api.plugin('/write', { method: 'POST', body: {}, ...(timeoutMs ? { timeoutMs } : {}) }),
        error => { assert.equal(error.name, 'MutationUncertainError'); assert.equal(error.cause.name, 'TimeoutError'); return true; });
    // The caller's own cancel stays a cancel, whatever reason it gives.
    h.manager.CONFIG.retry.timeoutBudgetMs = 15000;
    for (const [reason, method] of [[undefined, 'GET'], ['left', 'GET'], ['left', 'POST']]) {
        const controller = new h.window.AbortController();
        const pending = assert.rejects(h.api.fetch(`/cancelled-${reason}-${method}`, { method, signal: controller.signal, timeoutMs: 60000 }), { name: 'AbortError' });
        controller.abort(reason); await pending;
    }
});

test('a caller that waits longer than the retry budget gets the time it asked for; its own deadline still ends the request', async t => {
    const wire = transport(), h = setup(t, wire); h.manager.CONFIG.retry.timeoutBudgetMs = 5;
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    const slow = h.api.fetch('/indexers', { timeoutMs: 60000, skipRetry: true });
    await pause(40);
    assert.equal(wire.calls[0].options.signal.aborted, false, 'the default budget does not cut it off');
    finish(wire.calls[0], { ok: true }); assert.equal((await slow).ok, true);
    await assert.rejects(h.api.fetch('/indexers-2', { timeoutMs: 20, skipRetry: true }), { name: 'TimeoutError' });
    assert.equal(wire.calls[1].options.signal.aborted, true);
});

test('decoder boundary validates network and cached payloads without hiding malformed JSON', async t => {
    let payload = { count: 'wrong' }, calls = 0;
    const h = setup(t, { fetch: async () => { calls++; return jsonResponse(payload); } });
    const decode = value => { if (typeof value?.count !== 'number') throw new Error('count must be numeric'); return value.count; };
    await assert.rejects(h.api.fetchDecoded('/data', decode, { cacheKey: 'data' }), { name: 'DecodeError' });
    await assert.rejects(h.api.fetchDecoded('/data', decode, { cacheKey: 'data' }), { name: 'DecodeError' }); assert.equal(calls, 1);
    payload = { count: 3 }; h.manager.clearCache();
    assert.equal(await h.api.pluginDecoded('/data', decode), 3);
    h.window.fetch = async () => new Response('{broken');
    await assert.rejects(h.api.jfDecoded('/bad', decode), { name: 'SyntaxError' });
});

test('base-path resolution and auth overrides survive the adapter boundary', async t => {
    const calls = []; const h = setup(t, { apiClient: { getUrl: path => `https://host.test/jellyfin${path}` },
        fetch: async (...args) => { calls.push(args); return jsonResponse({}); } });
    await h.api.plugin('/settings', { method: 'POST', headers: { 'content-type': 'application/custom' }, body: { nested: true } });
    assert.equal(calls[0][0], 'https://host.test/jellyfin/JellyfinEnhanced/settings');
    assert.equal(calls[0][1].headers.Authorization, 'MediaBrowser Token="test-token"');
    assert.equal(calls[0][1].headers['Content-Type'], undefined);
    await h.api.fetch('https://other.test', { auth: false }); assert.equal(calls[1][1].headers.Authorization, undefined);
});

test('decorative lane widens while idle but reserves a normal slot', async t => {
    const wire = transport(), h = setup(t, wire);
    const low = Array.from({ length: 4 }, (_, i) => h.api.fetch(`/low${i}`, { priority: 'low' }));
    assert.equal(wire.calls.length, 3);
    const normal = h.api.fetch('/normal'); assert.equal(wire.calls.length, 4); assert.equal(wire.calls[3].url, '/normal');
    finish(wire.calls[0]); await flush(); assert.equal(wire.calls.length, 4, 'low cap shrinks while normal work runs');
    finish(wire.calls[3]); await flush(); assert.equal(wire.calls.length, 5);
    for (const call of wire.calls) finish(call); await Promise.all([...low, normal]);
});

test('requests that wait for Seerr or Sonarr never hold up one the server answers itself', async t => {
    const wire = transport(), h = setup(t, wire), sent = () => wire.calls.map(call => call.url.replace(/^.*JellyfinEnhanced/, ''));
    // A Seerr that hangs keeps what asks for it for 15 seconds; the item page before asked for more than there are places.
    const slow = ['/jellyseerr/user-status', '/arr/requests/pending-count', '/tmdb/movie/1', '/arr/progress', '/jellyseerr/movie/1', '/mdblist-ratings/movie/1'].map(path => h.api.plugin(path));
    assert.equal(wire.calls.length, 4);
    const feed = h.api.plugin('/activity?limit=200'), streams = h.api.plugin('/active-streams/sessions'); await flush();
    assert.deepEqual(sent().slice(4), ['/activity?limit=200'], 'one more place, for one request at a time');
    finish(wire.calls[4], { items: [] }); await feed; await flush();
    assert.deepEqual(sent().slice(5), ['/active-streams/sessions']);
    const decoration = h.api.plugin('/watch-progress/u/1', { priority: 'low' }); await flush();
    assert.equal(wire.calls.length, 6, 'the place is taken');
    finish(wire.calls[5]); await streams; await flush();
    assert.deepEqual(sent().slice(6), ['/watch-progress/u/1']);
    // With a place free again the queue goes on in its order, and there is no fifth place.
    finish(wire.calls[0]); await flush();
    assert.equal(wire.calls.length, 7);
    finish(wire.calls[6]); await decoration; await flush();
    assert.deepEqual(sent().slice(7), ['/jellyseerr/movie/1']);
    for (const call of wire.calls) finish(call);
    await flush(); finish(wire.calls[8]); await Promise.all(slow);
    assert.equal(wire.calls.length, 9);
});

test('while Seerr holds every place, Sonarr and the server each have one of their own', async t => {
    const wire = transport(), h = setup(t, wire), sent = () => wire.calls.map(call => call.url.replace(/^.*JellyfinEnhanced/, ''));
    const seerr = ['/jellyseerr/movie/1', '/jellyseerr/movie/2', '/arr/requests?take=20', '/arr/issues', '/jellyseerr/movie/3'].map(path => h.api.plugin(path));
    const calendar = h.api.plugin('/arr/calendar?start=1'), queue = h.api.plugin('/arr/queue'), feed = h.api.plugin('/activity?limit=200'); await flush();
    assert.deepEqual(sent().slice(4), ['/arr/calendar?start=1', '/activity?limit=200']);
    finish(wire.calls[4]); await calendar; finish(wire.calls[5]); await feed; await flush();
    assert.deepEqual(sent().slice(6), ['/arr/queue']);
    finish(wire.calls[6]); await queue; await flush();
    assert.equal(wire.calls.length, 7, 'Seerr itself gets no fifth place');
    for (const call of wire.calls) finish(call);
    await flush(); finish(wire.calls[7]); await Promise.all(seerr);
});

test('a normal dedup subscriber promotes a queued low request', async t => {
    const wire = transport(), h = setup(t, wire); h.manager.CONFIG.concurrency.maxConcurrent = 1;
    const blocker = h.api.fetch('/block');
    const low = h.api.fetch('/target', { priority: 'low' });
    const other = h.api.fetch('/other', { priority: 'low' });
    const normal = h.api.fetch('/target');
    finish(wire.calls[0]); await blocker; await flush();
    assert.equal(wire.calls[1].url, '/target'); assert.equal(wire.calls[1].options.priority, undefined);
    finish(wire.calls[1]); await Promise.all([low, normal]); await flush();
    finish(wire.calls[2]); await other; assert.equal(wire.calls.length, 3);
});

test('navigation demotes retained decorative requests behind new-page lookups', async t => {
    const wire = transport(), h = setup(t, wire); h.manager.CONFIG.concurrency.maxConcurrent = 1;
    const block = h.api.fetch('/block'), old = h.api.fetch('/old', { priority: 'low' });
    h.window.history.pushState({}, '', '#!/next');
    const fresh = h.api.fetch('/fresh', { priority: 'low' }); finish(wire.calls[0]); await block; await flush();
    assert.equal(wire.calls[1].url, '/fresh'); finish(wire.calls[1]); await fresh; await flush();
    assert.equal(wire.calls[2].url, '/old'); finish(wire.calls[2]); await old;
});

test('bounded queues evict oldest retained decorations but reject excess normal work', async t => {
    const wire = transport(), h = setup(t, wire);
    Object.assign(h.manager.CONFIG.concurrency, { maxConcurrent: 1, maxQueueSize: 1, maxLowQueueSize: 1 });
    const block = h.api.fetch('/block');
    const old = assert.rejects(h.api.fetch('/old', { priority: 'low' }), { name: 'AbortError' });
    h.window.history.pushState({}, '', '#!/next');
    const fresh = h.api.fetch('/fresh', { priority: 'low' }); await old;
    const normal = h.api.fetch('/normal'); await assert.rejects(h.api.fetch('/excess'), /queue full/);
    await assert.rejects(h.api.fetch('/low-excess', { priority: 'low' }), /queue full/);
    finish(wire.calls[0]); await block; await flush(); assert.equal(wire.calls[1].url, '/normal');
    finish(wire.calls[1]); await normal; await flush(); finish(wire.calls[2]); await fresh;
});

test('cancellation after slot reservation cannot run the cancelled function or leak a slot', async t => {
    const h = setup(t), m = h.manager, gate = deferred(), ctl = new h.window.AbortController();
    m.CONFIG.concurrency.maxConcurrent = 1;
    const first = m.withConcurrencyLimit(() => gate.promise);
    let ran = false;
    const second = m.withConcurrencyLimit(async () => { ran = true; }, { signal: ctl.signal });
    const rejected = assert.rejects(second, { name: 'AbortError' });
    gate.resolve(); ctl.abort(); await Promise.all([first, rejected]);
    assert.equal(ran, false); assert.equal(await m.withConcurrencyLimit(async () => 42), 42);
});

test('metrics retain section counts, transport attempts and queue wait lanes', async t => {
    const wire = transport(), h = setup(t, wire), m = h.manager;
    m.CONFIG.concurrency.maxConcurrent = 1; m.metrics.enabled = true; m.startMeasurement('details');
    m.recordRequest('details', 2048, true);
    const first = h.api.fetch('/first'), second = h.api.fetch('/second');
    finish(wire.calls[0]); await first; await flush(); finish(wire.calls[1]); await second;
    const result = m.endMeasurement('details'); assert.equal(result.requests, 1); assert.equal(result.bytes, 2048); assert.equal(result.cacheHits, 1);
    const metrics = m.getMetrics(); assert.equal(metrics.requests.length, 2); assert.equal(metrics.queueWaits[0].priority, 'normal');
    assert.ok(metrics.queueWaits[0].waitMs >= 0); m.resetMetrics(); assert.deepEqual(plain(m.getMetrics()), { sections: {}, requests: [], queueWaits: [] });
});

test('cached results cannot cross a synchronous identity transition before delivery', async t => {
    let user = 'a'; const h = setup(t, { apiClient: { getCurrentUserId: () => user } });
    h.manager.setCache('private', { owner: 'a' });
    const pending = h.api.fetch('/private', { cacheKey: 'private' });
    user = 'b'; h.JE.session.checkNow('switch');
    await assert.rejects(pending, { name: 'AbortError' });
});

test('legacy dedup promotion reaches the shared scheduler admission object', async t => {
    const h = setup(t), m = h.manager, gate = deferred(), lowGate = deferred(), order = [];
    m.CONFIG.concurrency.maxConcurrent = 1;
    const block = m.withConcurrencyLimit(() => gate.promise);
    const lowOptions = { priority: 'low' };
    const other = m.withConcurrencyLimit(async () => { order.push('other'); }, { priority: 'low' });
    const low = m.deduplicatedFetch('low', () => m.withConcurrencyLimit(async () => { order.push('promoted'); return lowGate.promise; }, lowOptions), undefined, lowOptions);
    const normal = m.deduplicatedFetch('low', async () => { throw new Error('must join'); });
    gate.resolve(); await block; await flush(); assert.deepEqual(order, ['promoted']);
    lowGate.resolve(); await Promise.all([low, normal, other]); assert.deepEqual(order, ['promoted', 'other']);
});

test('retry jitter and clamping use the configured bounded exponential schedule', async t => {
    // Jellyfin's page API is present, so navigation hooks it at once instead of polling for it every 100 ms: the
    // poll's timer would join the spied delays whenever the retries take over 100 ms of wall time.
    let calls = 0; const h = setup(t, { fetch: async () => ++calls < 4 ? jsonResponse({}, 503) : jsonResponse({ ok: true }),
        globals: { Emby: { Page: {} } } });
    const timers = [], original = h.window.setTimeout.bind(h.window);
    h.window.setTimeout = (callback, ms) => { timers.push(ms); return original(callback, ms); };
    h.window.Math.random = () => 0;
    Object.assign(h.manager.CONFIG.retry, { maxAttempts: 4, baseDelayMs: 10, maxDelayMs: 20, jitterFactor: 0.3 });
    assert.equal((await h.api.fetch('/retry')).ok, true);
    assert.deepEqual(timers.filter(ms => ms < 1000), [7, 14, 14]); assert.equal(calls, 4);
});

test('legacy callback synchronous exceptions reject without occupying a dedup key', async t => {
    const h = setup(t);
    await assert.rejects(h.manager.deduplicatedFetch('key', () => { throw new Error('synchronous'); }), /synchronous/);
    assert.equal(await h.manager.deduplicatedFetch('key', async () => 7), 7);
});

for (const legacy of [false, true]) test(`cancellation after headers reaches the ${legacy ? 'legacy' : 'core'} fetch body`, async t => {
    const body = deferred(); let signal;
    const h = setup(t, { fetch: async (_url, init) => {
        signal = init.signal;
        return { ok: true, status: 200, text: () => body.promise };
    } });
    const controller = new h.window.AbortController();
    if (legacy) {
        const response = await h.manager.fetchWithRetry('/stream', { signal: controller.signal });
        controller.abort();
        assert.equal(signal.aborted, true);
        body.resolve('{}');
        await response.text();
    } else {
        const pending = h.api.fetch('/stream', { signal: controller.signal });
        const rejected = assert.rejects(pending, { name: 'AbortError' });
        await flush(); controller.abort(); await rejected;
        assert.equal(signal.aborted, true);
        body.resolve('{}');
    }
});

test('a browser without AbortSignal.reason still tells a timeout from a cancel', async t => {
    // Chrome before 98 and Safari before 15.4 have neither it nor AbortSignal.any.
    const h = createHarness({ fetch: (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))) });
    t.after(() => h.close());
    delete h.window.AbortSignal.any;
    Object.defineProperty(h.window.AbortSignal.prototype, 'reason', { value: undefined, configurable: true });
    for (const file of ['navigation', 'session', 'api-client']) h.load(`core/${file}.js`);
    const api = h.JE.core.api;
    const caller = new h.window.AbortController();
    for (const signal of [undefined, caller.signal]) await assert.rejects(api.plugin('/slow', { signal, timeoutMs: 5 }), { name: 'TimeoutError' });
    await assert.rejects(api.plugin('/write', { method: 'POST', body: {}, timeoutMs: 5 }), { name: 'MutationUncertainError' });
    const cancelled = assert.rejects(api.plugin('/slow', { signal: caller.signal, timeoutMs: 60000 }), { name: 'AbortError' });
    caller.abort();
    await cancelled;
});

test('without AbortSignal.any requests still run, cancel through every signal and leave no listener behind', async t => {
    // Chrome before 116, Firefox before 124 and Safari before 17.4 have no AbortSignal.any.
    const wire = transport(), h = createHarness(wire); t.after(() => h.close());
    delete h.window.AbortSignal.any;
    for (const file of ['navigation', 'session', 'api-client']) h.load(`core/${file}.js`);
    const api = h.JE.core.api;
    const done = api.fetch('/plain');
    assert.equal(wire.calls.length, 1); finish(wire.calls[0], { ok: true }); assert.equal((await done).ok, true);
    const caller = new h.window.AbortController(), listening = new Set();
    const add = caller.signal.addEventListener.bind(caller.signal), remove = caller.signal.removeEventListener.bind(caller.signal);
    caller.signal.addEventListener = (type, listener, options) => { listening.add(listener); add(type, listener, options); };
    caller.signal.removeEventListener = (type, listener, options) => { listening.delete(listener); remove(type, listener, options); };
    // A deadline aborts the request while the caller's own signal stays open: the composed signals let go of it.
    await assert.rejects(api.fetch('/slow', { signal: caller.signal, timeoutMs: 5 }), { name: 'TimeoutError' });
    assert.equal(wire.calls[1].options.signal.aborted, true);
    assert.equal(listening.size, 0);
    const cancelled = api.fetch('/cancelled', { method: 'POST', signal: caller.signal });
    const rejected = assert.rejects(cancelled, { name: 'AbortError' }); caller.abort(new Error('caller left')); await rejected;
    assert.equal(wire.calls[2].options.signal.aborted, true);
    assert.equal(wire.calls[2].options.signal.reason?.message, 'caller left');
});

for (const call of ['fetch', 'jf', 'plugin']) test(`a skipCache read never joins a read that began earlier (${call})`, async t => {
    const wire = transport(), h = setup(t, wire);
    const before = h.api[call]('/title');
    // Something changed on the server since: this read is there to see it.
    const after = h.api[call]('/title', { skipCache: true });
    assert.equal(wire.calls.length, 2);
    finish(wire.calls[1], { state: 'new' }); finish(wire.calls[0], { state: 'old' });
    assert.equal((await after).state, 'new'); assert.equal((await before).state, 'old');
});

test('a keyed skipCache read never joins either, and a later plain read is served what it stored', async t => {
    const wire = transport(), h = setup(t, wire);
    const before = h.api.fetch('/title', { cacheKey: 'title' });
    const after = h.api.fetch('/title', { cacheKey: 'title', skipCache: true });
    assert.equal(wire.calls.length, 2);
    finish(wire.calls[0], { state: 'old' }); await before;
    finish(wire.calls[1], { state: 'new' }); assert.equal((await after).state, 'new');
    assert.equal((await h.api.fetch('/title', { cacheKey: 'title' })).state, 'new');
    assert.equal(wire.calls.length, 2);
});

/** Headers at once, bodies when the test says so. */
function headersOnly() {
    const calls = [];
    return { calls, async fetch(url, options) {
        const body = deferred(); calls.push({ url, options, body });
        const read = () => body.promise;
        return { ok: true, status: 200, text: read, json: () => body.promise.then(JSON.parse) };
    } };
}

test('answers whose bodies never finish run out of time and give their places back', async t => {
    const wire = headersOnly(), h = setup(t, wire);
    const stalled = [1, 2, 3, 4].map(n => assert.rejects(h.api.fetch(`/stalled-${n}`), { name: 'TimeoutError' }));
    await settle();
    assert.equal(wire.calls.length, 4, 'all four are out and have their headers');
    const fifth = h.api.fetch('/fifth'); await settle();
    assert.equal(wire.calls.length, 4, 'the fifth waits for a place');
    await advance(15000);
    assert.equal(wire.calls.length, 5, 'one budget later it is sent, and nothing was sent twice');
    await Promise.all(stalled);
    assert.ok(wire.calls.slice(0, 4).every(call => call.options.signal.aborted), 'the stalled transports are ended');
    wire.calls[4].body.resolve('{"ok":true}'); assert.equal((await fifth).ok, true);
});

test('a longer deadline of the caller covers the body too', async t => {
    const wire = headersOnly(), h = setup(t, wire);
    const slow = h.api.fetch('/indexers', { timeoutMs: 60000 });
    await advance(40000); assert.equal(wire.calls[0].options.signal.aborted, false);
    wire.calls[0].body.resolve('{"ok":true}'); assert.equal((await slow).ok, true);
});

for (const [how, end] of [['never finishes', () => advance(15000)], ['breaks off', call => call.body.reject(new TypeError('network error'))]])
    test(`a write whose answer ${how} has an unknown outcome and is not sent again`, async t => {
        const wire = headersOnly(), h = setup(t, wire);
        const failed = assert.rejects(h.api.plugin('/write', { method: 'POST', body: {} }), { name: 'MutationUncertainError' });
        await settle(); assert.equal(wire.calls.length, 1);
        await end(wire.calls[0]); await failed; await advance(20000);
        assert.equal(wire.calls.length, 1);
    });

test('a response of the request manager keeps its deadline until its body is read, and no longer', async t => {
    const wire = headersOnly(), h = setup(t, wire);
    const slot = path => h.manager.withConcurrencyLimit(async () => (await h.manager.fetchWithRetry(path)).json());
    const stalled = assert.rejects(slot('/stalled'), { name: 'TimeoutError' });
    const read = slot('/read'); await settle();
    wire.calls[1].body.resolve('{"ok":true}'); assert.equal((await read).ok, true);
    await advance(15000); await stalled;
    assert.equal(wire.calls[0].options.signal.aborted, true);
    assert.equal(wire.calls[1].options.signal.aborted, false);
});

test('without AbortSignal.any every finished operation lets go of the signals it listened to', async t => {
    let answer = async () => jsonResponse({ ok: true });
    const h = createHarness({ fetch: (url, options) => answer(url, options) }); t.after(() => h.close());
    delete h.window.AbortSignal.any;
    // Every signal of the window: the callers' own and the identity's, which lives as long as the sign-in.
    let listening = 0;
    const { prototype } = h.window.EventTarget, { addEventListener, removeEventListener } = prototype, seen = new WeakMap();
    const isSignal = target => target instanceof h.window.AbortSignal;
    prototype.addEventListener = function (type, listener, options) {
        if (isSignal(this)) { const mine = seen.get(this) ?? seen.set(this, new Set()).get(this); if (!mine.has(listener)) { mine.add(listener); listening++; } }
        return addEventListener.call(this, type, listener, options);
    };
    prototype.removeEventListener = function (type, listener, options) {
        if (isSignal(this) && seen.get(this)?.delete(listener)) listening--;
        return removeEventListener.call(this, type, listener, options);
    };
    for (const file of ['navigation', 'session', 'api-client']) h.load(`core/${file}.js`);
    const { api } = h.JE.core, { manager } = api, { signal } = new h.window.AbortController();
    Object.assign(manager.CONFIG.retry, { baseDelayMs: 0, jitterFactor: 0 });
    const before = listening;
    const operations = {
        read: () => api.fetch('/read', { signal }), shared: () => Promise.all([api.jf('/shared', { signal }), api.jf('/shared')]),
        write: () => api.plugin('/write', { method: 'POST', body: {}, signal }), pool: () => manager.withConcurrencyLimit(async () => 1, { signal }),
        dedup: () => manager.deduplicatedFetch('key', async () => 1, signal),
        response: async () => (await manager.fetchWithRetry('/response', { signal })).json()
    };
    for (const [name, run] of Object.entries(operations)) { await run(); assert.equal(listening, before, `${name}: success`); }
    answer = async () => jsonResponse({ message: 'no' }, 404);
    for (const name of ['read', 'shared', 'write', 'response']) { await assert.rejects(operations[name](), { name: 'HttpError' }); assert.equal(listening, before, `${name}: refused`); }
    answer = async () => { throw new TypeError('offline'); };
    for (const name of ['read', 'write', 'response']) { await assert.rejects(operations[name]()); assert.equal(listening, before, `${name}: failed`); }
    // A response is still cancelled after its headers, and one that nobody reads is given up with its deadline.
    answer = async () => jsonResponse({ ok: true });
    const caller = new h.window.AbortController(); let sent;
    answer = async (_url, options) => { sent = options.signal; return jsonResponse({ ok: true }); };
    await manager.fetchWithRetry('/stream', { signal: caller.signal });
    caller.abort(); assert.equal(sent.aborted, true); assert.equal(listening, before, 'cancelled stream');
    await manager.fetchWithRetry('/unread', { signal }); await advance(15000);
    assert.equal(listening, before, 'unread response');
});

test('a prepared answer takes the place of a GET\'s request, a prepared "not here" does not, and neither outlives its user or its caller', async t => {
    const wire = transport(), h = setup(t, wire), prepared = new Map();
    h.manager.usePrepared(url => prepared.get(url) ?? null);
    prepared.set('/held', Promise.resolve({ held: true })); prepared.set('/empty', Promise.resolve(null)); prepared.set('/gone', Promise.resolve(undefined));
    assert.equal((await h.api.fetch('/held', { cacheKey: 'held' })).held, true);
    assert.equal(h.manager.getCached('held').held, true, 'cached like an answer of the route');
    assert.equal(await h.api.fetch('/empty'), null, 'null is an answer');
    assert.equal(wire.calls.length, 0);
    const gone = h.api.fetch('/gone'); await flush(); finish(wire.calls[0], { route: true }); assert.equal((await gone).route, true);
    // What asks for a new answer, and what is not a GET, goes to the server.
    const anew = h.api.fetch('/held', { skipCache: true }); finish(wire.calls[1], { anew: true }); assert.equal((await anew).anew, true);
    const post = h.api.fetch('/held', { method: 'POST' }); finish(wire.calls[2], { saved: true }); assert.equal((await post).saved, true);
    // The caller leaves, and the user changes, while it is on its way.
    const late = deferred(), ctl = new h.window.AbortController(); prepared.set('/late', late.promise);
    const left = assert.rejects(h.api.fetch('/late', { signal: ctl.signal }), { name: 'AbortError' }); ctl.abort(); await left;
    const other = assert.rejects(h.api.fetch('/late', { cacheKey: 'late' }));
    h.window.ApiClient.getCurrentUserId = () => 'user-b'; h.JE.session.checkNow('switch'); late.resolve({ of: 'user-a' }); await other;
    assert.equal(h.manager.getCached('late'), null); assert.equal(wire.calls.length, 3);
});

/** A page being opened, as the loader reports it; `state` is what it says. */
function openingPage(h, state = 'shown') { const page = { state }; h.api.pageOpens(() => page.state); return page; }
const brokenOff = wire => wire.calls.filter(call => call.options.signal.aborted).map(call => call.url.match(/[a-z]+\d?$/)[0]);

test('for each thing a page being opened waits for, one read that can wait is broken off, the oldest first; they go out again when the page has its answers', async t => {
    const wire = transport(), h = setup(t, wire);
    const tags = [1, 2, 3].map(n => h.api.aside(`/tags${n}`)), count = h.api.jf('/count', { givesWay: true, skipCache: true });
    const home = h.api.jf('/home');
    await advance(5000);
    assert.deepEqual(brokenOff(wire), [], 'nothing is broken off without a page');
    openingPage(h); await advance(1000);
    assert.deepEqual(brokenOff(wire), [], 'nor for what another feature asked for long before');
    finish(wire.calls[4]); await home;

    openingPage(h);
    const queue = h.api.jf('/queue'), low = h.api.jf('/links', { priority: 'low' });
    await advance(100);
    assert.deepEqual(brokenOff(wire), [], 'an answer may come at once');
    await advance(100);
    assert.deepEqual(brokenOff(wire), ['tags1'], 'its own request is in line for that connection; a decoration gets none');
    const list = h.api.jf('/list'); await advance(300);
    assert.deepEqual(brokenOff(wire), ['tags1', 'tags2']);
    const late = h.api.aside('/tags4');
    await advance(3000);
    assert.equal(wire.calls.length, 8, 'none goes out as long as the page waits');
    for (const call of wire.calls.slice(5)) finish(call, { page: true });
    assert.deepEqual(plain(await Promise.all([queue, low, list])), [{ page: true }, { page: true }, { page: true }]);
    await advance(500); assert.equal(wire.calls.length, 8, 'the page may ask for more');
    await advance(700);
    assert.deepEqual(wire.calls.slice(8).map(call => call.url.match(/tags\d/)[0]).sort(), ['tags1', 'tags2', 'tags4']);
    finish(wire.calls[2], { first: true }); finish(wire.calls[3], { first: true });
    for (const call of wire.calls.slice(8)) finish(call, { again: true });
    assert.deepEqual(plain(await Promise.all([...tags, count, late])), [{ again: true }, { again: true }, { first: true }, { first: true }, { again: true }]);
});

test('a page whose requests are answered at once costs the reads that can wait nothing', async t => {
    const wire = transport(), h = setup(t, wire), tags = h.api.aside('/tags');
    openingPage(h);
    for (let i = 0; i < 5; i++) { const read = h.api.jf(`/part${i}`); await advance(100); finish(wire.calls.at(-1)); await read; }
    await advance(3000);
    assert.deepEqual([wire.calls.length, brokenOff(wire)], [6, []]);
    finish(wire.calls[0], { ok: true }); assert.equal((await tags).ok, true);
});

test('the code of a page counts as what it waits for; its being left, or ten seconds, end the waiting', async t => {
    for (const leaves of [true, false]) {
        const wire = transport(), h = setup(t, wire);
        const tags = h.api.aside('/tags'), page = openingPage(h, 'loading'), arrived = h.api.pageAwaits();
        await advance(200);
        assert.deepEqual(brokenOff(wire), ['tags']);
        arrived();
        await advance(4000); assert.equal(wire.calls.length, 1, 'its modules have not run');
        if (leaves) page.state = 'left';
        await advance(100); assert.equal(wire.calls.length, leaves ? 2 : 1);
        await advance(7000); assert.equal(wire.calls.length, 2);
        finish(wire.calls[1], { ok: true }); assert.equal((await tags).ok, true);
    }
});

test('a read that can wait is not sent for the next account, nor is a failure of its own tried again', async t => {
    let user = 'a'; const wire = transport(), h = setup(t, { ...wire, apiClient: { getCurrentUserId: () => user } });
    const old = h.api.aside('/tags'); openingPage(h); void h.api.jf('/page').catch(() => {}); await advance(1000);
    assert.deepEqual(brokenOff(wire), ['tags']);
    const gone = assert.rejects(old, { name: 'AbortError' });
    user = 'b'; await advance(5000); await gone;
    await advance(12_000);
    assert.equal(wire.calls.filter(call => call.url.includes('/tags')).length, 1);
    const failing = h.api.aside('/tags'); await settle();
    wire.calls.at(-1).resolve(jsonResponse({ message: 'off' }, 404));
    await assert.rejects(failing, { name: 'HttpError', status: 404 });
    assert.equal(wire.calls.filter(call => call.url.includes('/tags')).length, 2);
});

test('dropping what is known of title 12 leaves title 123 alone, kept or on its way', async t => {
    const wire = transport(), h = setup(t, wire);
    h.manager.setCache('jellyseerr:/movie/123', { kept: true }); h.manager.setCache('jellyseerr:/movie/12?language=de', { old: true });
    const other = h.api.fetch('/on-its-way', { cacheKey: 'jellyseerr:/movie/124' });
    h.manager.clearCacheMatching('jellyseerr:/movie/12');
    assert.equal(h.manager.getCached('jellyseerr:/movie/123')?.kept, true);
    assert.equal(h.manager.getCached('jellyseerr:/movie/12?language=de'), null);
    const joined = h.api.fetch('/on-its-way', { cacheKey: 'jellyseerr:/movie/124' });
    assert.equal(wire.calls.length, 1);
    finish(wire.calls[0], { ok: true }); await other; await joined;
    assert.equal(h.manager.getCached('jellyseerr:/movie/124')?.ok, true);
});
