import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import './runtime/setup.mjs';
import { JSDOM, VirtualConsole } from 'jsdom';
import jsdomNodes from 'jsdom/lib/jsdom/living/generated/utils.js';
import { after } from 'node:test';
import { advance, clock } from './runtime/clock.mjs';
import { evaluate } from './runtime/scripts.mjs';

const { implForWrapper, wrapperForImpl } = jsdomNodes;
export const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const config = join(repo, 'Jellyfin.Plugin.JellyfinEnhanced', 'Configuration');
let html;
/** The generated page. */
export const pageHtml = () => (html ??= readFileSync(join(config, 'configPage.html'), 'utf8'));

/** What GET Configuration/jeAdmin.js serves: the engine, then every admin script in order. */
export function servedEngine() {
    return (served ??= [engineCore(), ...readdirSync(join(config, 'admin')).filter(f => f.endsWith('.js')).sort()
        .map(f => readFileSync(join(config, 'admin', f), 'utf8'))].join('\n'));
}
let served, core;
const engineCore = () => (core ??= readFileSync(join(config, 'jeAdmin.js'), 'utf8'));

export const clone = value => JSON.parse(JSON.stringify(value));
/** What GET /JellyfinEnhanced/cache-key answers in the generated page: the running build's asset key (#1150). */
export const HARNESS_CACHE_KEY = '12.0.0.0-1';
/** Let `rounds` turns of zero-delay timers pass in the page: that many milliseconds of virtual time. */
export const settle = (window, rounds = 40) => advance(rounds);

const ADDRESS = '#/configurationpage?name=Jellyfin%20Enhanced';

/**
 * The generated page in a real parse: its startup and page scripts run as the host runs them, and
 * the page's jeAdmin.js script element is answered by the harness, so a test decides when and whether it loads.
 * @param {object} options
 * @param {'ok'|'missing'|'empty'|'partial'|'hold'} [options.engine]
 * @param {object} [options.saved] The stored configuration.
 * @param {(() => Promise<object>)} [options.getConfig] Replaces the configuration read.
 * @param {(request: object) => unknown} [options.ajax] Answers ApiClient.ajax first.
 * @param {(url: string) => unknown} [options.getJSON] Answers ApiClient.getJSON (default: an empty list).
 * @param {() => unknown} [options.getUsers] Answers ApiClient.getUsers (default: no users).
 * @param {(body: object) => void} [options.onPut] Runs once a configuration write has landed.
 * @param {object} [options.globals] Further browser globals, such as JellyfinEnhanced.
 * @param {string} [options.hash] The address the page opens at (default: the page itself, nothing more).
 * @param {object} [options.session] sessionStorage entries the browser kept, such as the tab shown last.
 * @param {(window: object) => void} [options.prepare] Runs before the page's markup is read, for anything else to set.
 */
export function bootGenerated({ engine = 'ok', saved = {}, getConfig, ajax, getJSON, getUsers, onPut, globals = {}, hash = ADDRESS, session = {}, prepare } = {}) {
    const logged = [];
    const virtualConsole = new VirtualConsole();
    virtualConsole.on('jsdomError', e => logged.push(String(e?.detail?.stack || e?.stack || e)));
    virtualConsole.on('error', (...a) => logged.push(a.map(String).join(' ')));
    const server = { config: clone(saved) };
    // patches: the settings each POST admin/settings changed; puts: the whole configuration after each write.
    const calls = { puts: [], patches: [], gets: 0, ajax: [], xhr: 0, engineRequests: 0, loading: 0, hidden: 0 };
    const held = {};
    /** How the server answers now; sharedPage() gives a page the answers of the test that has it. */
    const answers = { getConfig, ajax, getJSON, getUsers, onPut };
    /** The answers a test gave that have not come yet. */
    const waiting = new Set();
    const readConfig = async () => {
        try { return await awaited(answers.getConfig(calls.gets)); } catch (error) { state.unread = true; throw error; }
    };
    const awaited = answer => {
        if (typeof answer?.then === 'function') { const came = () => waiting.delete(answer); waiting.add(answer); answer.then(came, came); }
        return answer;
    };
    /** POST admin/settings: refuse what moved on since it was read, else write only the named settings. */
    const patchSettings = ({ Changes, Expected = {} }) => {
        const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
        const conflicts = Object.fromEntries(Object.keys(Changes)
            .filter(name => name in Expected && !same(server.config[name], Expected[name]) && !same(server.config[name], Changes[name]))
            .map(name => [name, server.config[name] ?? null]));
        if (Object.keys(conflicts).length) throw Object.assign(new Error('409'), { status: 409, json: async () => ({ conflicts }) });
        calls.patches.push(clone({ Changes, Expected }));
        Object.assign(server.config, clone(Changes));
        calls.puts.push(clone(server.config));
        answers.onPut?.(clone(server.config));
        return { values: clone(Changes) };
    };
    /** Who the client reads as; a test changes it the way an account switch changes the same ApiClient. */
    const identity = { token: 'token-a', userId: 'user-a', serverId: 'server-a', serverAddress: 'http://jf.test' };
    const state = { engine, unread: false };              // unread: a read of the configuration failed
    /** Answer the page's request for jeAdmin.js the way a browser answers a script element. */
    const deliver = (window, script) => {
        calls.engineRequests++;
        const run = () => { evaluate(window, servedEngine()); script.onload(); };
        if (state.engine === 'hold') held.release = run;
        else if (state.engine === 'missing') window.setTimeout(() => script.onerror(new window.Event('error')), 0);
        else if (state.engine === 'empty') window.setTimeout(() => script.onload(), 0);
        else if (state.engine === 'partial') window.setTimeout(() => { evaluate(window, engineCore()); script.onload(); }, 0);
        else window.setTimeout(run, 0);
    };
    let timers;
    const observers = [];
    const dom = new JSDOM(pageHtml(), {
        url: 'http://jf.test/web/' + hash,
        runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole,
        beforeParse(window) {
            timers = trackTimers(window);
            const { MutationObserver } = window;
            window.MutationObserver = class extends MutationObserver { constructor(callback) { super(callback); observers.push(this); } };
            const append = window.Node.prototype.appendChild;
            window.Node.prototype.appendChild = function (node) {
                if (node.tagName === 'SCRIPT' && /Configuration\/jeAdmin\.js/.test(node.src)) { deliver(window, node); return node; }
                return append.call(this, node);
            };
            Object.assign(window, globals);
            for (const [key, value] of Object.entries(session)) window.sessionStorage.setItem(key, value);
            window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
            window.scrollTo = () => {};
            window.HTMLElement.prototype.scrollIntoView = function () {};
            window.XMLHttpRequest = class { constructor() { calls.xhr++; } open() {} send() {} };
            window.fetch = async url => ({ ok: true, status: 200, json: async () => ({}), text: async () => (/\/JellyfinEnhanced\/cache-key$/.test(String(url)) ? HARNESS_CACHE_KEY : '') });
            window.Dashboard = {
                showLoadingMsg() { calls.loading++; }, hideLoadingMsg() { calls.hidden++; },
                processPluginConfigurationUpdateResult() {}, alert() {}, confirm() {},
            };
            window.ApiClient = {
                getUrl: (path, query) => 'http://jf.test/' + path.replace(/^\//, '') + (query ? '?' + new URLSearchParams(query) : ''),
                getPluginConfiguration: async () => { calls.gets++; return answers.getConfig ? readConfig() : clone(server.config); },
                updatePluginConfiguration: async (id, body) => { calls.puts.push(clone(body)); server.config = clone(body); answers.onPut?.(body); return {}; },
                ajax: async request => {
                    calls.ajax.push(request);
                    if (answers.ajax) { const r = await awaited(answers.ajax(request)); if (r !== undefined) return r; }
                    if (request.type === 'POST' && request.url.endsWith('/JellyfinEnhanced/admin/settings')) return patchSettings(JSON.parse(request.data));
                    return request.type === 'GET' || !request.type ? [] : {};
                },
                getJSON: async url => (answers.getJSON ? awaited(answers.getJSON(url)) : []), fetch: async () => ({}), getUsers: async () => (answers.getUsers ? awaited(answers.getUsers()) : []),
                accessToken: () => identity.token, getCurrentUserId: () => identity.userId, serverId: () => identity.serverId,
                serverAddress: () => identity.serverAddress, serverVersion: () => '12.0.0',
            };
            prepare?.(window);
        },
    });
    const { window } = dom;
    const page = () => window.document.getElementById('JellyfinEnhancedPage');
    const ready = async () => {
        const drawn = () => window.document.querySelector('.jea-layout') || window.document.querySelector('.je-admin-load-error');
        for (const end = clock.elapsed + 2000; clock.elapsed < end && !drawn();) await advance(5);
        await settle(window);
    };
    const show = () => page().dispatchEvent(new window.Event('pageshow'));
    return { dom, window, document: window.document, page, ready, show, calls, server, held, state, logged, identity, answers, waiting, timers, observers, close: () => dom.window.close() };
}

/** Counts what a window has waiting: `timeouts` (animation frames too) and `intervals`; those in `paused` do nothing. */
function trackTimers(window) {
    const timeouts = new Set(), intervals = new Set(), intervalMap = new Map();
    const tracked = { timeouts, intervals, paused: null };
    for (const [start, stop] of [['setTimeout', 'clearTimeout'], ['requestAnimationFrame', 'cancelAnimationFrame']]) {
        const starts = window[start], stops = window[stop], kind = start + ' ';
        window[start] = (callback, ...rest) => {
            const id = starts.call(window, (...args) => { timeouts.delete(kind + id); return callback.apply(window, args); }, ...rest);
            timeouts.add(kind + id);
            return id;
        };
        window[stop] = id => { timeouts.delete(kind + id); stops.call(window, id); };
    }
    const { setInterval, clearInterval } = window;
    window.setInterval = (callback, ...rest) => {
        let id;
        const fn = (...args) => { if (!tracked.paused?.has(id)) callback.apply(window, args); };
        const raw = setInterval.call(window, fn, ...rest);
        id = raw;
        intervalMap.set(id, { fn, rest, raw });
        intervals.add(id);
        return id;
    };
    window.clearInterval = id => {
        const entry = intervalMap.get(id);
        if (entry) {
            if (entry.raw !== null) clearInterval.call(window, entry.raw);
            intervalMap.delete(id);
        } else {
            clearInterval.call(window, id);
        }
        intervals.delete(id);
    };
    tracked.suspend = keep => {
        for (const id of keep) {
            const entry = intervalMap.get(id);
            if (entry && entry.raw !== null) { clearInterval.call(window, entry.raw); entry.raw = null; }
        }
    };
    tracked.resume = keep => {
        for (const id of keep) {
            const entry = intervalMap.get(id);
            if (entry && entry.raw === null) entry.raw = setInterval.call(window, entry.fn, ...entry.rest);
        }
    };
    return tracked;
}

// ---- one page for many tests -----------------------------------------------------------------------------------------
// Drawing the page costs several times what loading settings into it does, and jellyfin-web keeps the page it drew: an
// administrator who comes back is shown the same page, which reads the configuration again ('pageshow'). Tests of what
// happens from there on share one drawn page. Between two tests everything outside the page's own closures is put back:
// the document, the window, storage, the address, and what was still to happen. What the page keeps about changes (saved
// ones for Undo, held and unsaved ones, which it would carry over into the next load, or save) belongs to who made them:
// it forgets all of it when someone else signs in, so between two tests someone does. Of the other closures, a load
// itself sets all but what the page last heard (which plugins are there, a service's usage), so that is old only while a
// new answer is missing: a page that waits for one is not handed on, and a test that withholds one needs a new page
// (sharePage says so).
// The proof is admin-config-shared-page.test.mjs, and for each test JE_ADMIN_PAGES=check: it compares what the test gets
// with a new page shown the same way. JE_ADMIN_PAGES=new draws a page for every test.

/** Remember an object's own properties; the returned function puts them back. (One with a getter is jsdom's and stays.) */
function remember(object) {
    const kept = new Map(Reflect.ownKeys(object).map(name => [name, Object.getOwnPropertyDescriptor(object, name)]));
    return () => {
        for (const name of Reflect.ownKeys(object)) if (!kept.has(name)) delete object[name];
        for (const [name, then] of kept) {
            const now = Object.getOwnPropertyDescriptor(object, name);
            if (then.get || !then.configurable || now?.value === then.value) continue;
            Object.defineProperty(object, name, then);
        }
    };
}

const DEFAULTS = { token: 'token-a', userId: 'user-a', serverId: 'server-a', serverAddress: 'http://jf.test' };
/** Who uses the page between two tests. */
const STRANGER = { token: 'token-none', userId: 'nobody', serverId: 'server-none', serverAddress: 'http://nowhere.test' };

/**
 * Remember all of a document: the children, attributes and text of every node and the value of every control. The
 * returned function puts back what is different. (It looks at jsdom's own nodes: the wrappers would cost ten times as much.)
 */
function rememberDocument(document) {
    const nodes = [], controls = [];
    (function add(node) {
        const children = [];
        for (let child = node.firstChild; child !== null; child = child.nextSibling) children.push(child);
        nodes.push({
            node, children, text: node._data, version: node._version, attrVer: node._jeAttrVer || 0,
            attributes: node._attributeList?.map(({ _qualifiedName, _value }) => [_qualifiedName, _value]),
        });
        for (const child of children) add(child);
    })(implForWrapper(document.documentElement));
    for (const element of document.querySelectorAll('input:not([type="file"]), select, textarea')) controls.push([element, element.value, element.checked]);
    return () => {
        for (let idx = 0; idx < nodes.length; idx++) {
            const entry = nodes[idx], { node, children, text, attributes } = entry;
            if (text !== undefined) { if (node._data !== text) node.data = text; continue; }
            if (node._version !== entry.version) {
                let at = node.firstChild, i = 0;
                while (at !== null && at === children[i]) { at = at.nextSibling; i++; }
                if (at !== null || i < children.length) {
                    const kept = new Set(children);
                    for (let child = node.firstChild, next; child !== null; child = next) { next = child.nextSibling; if (!kept.has(child)) node.removeChild(child); }
                    at = node.firstChild;
                    for (const child of children) if (child === at) at = at.nextSibling; else node.insertBefore(child, at);
                }
                entry.version = node._version;
            }
            if (attributes === undefined || (node._jeAttrVer || 0) === entry.attrVer) continue;
            const now = node._attributeList;
            if (now.length !== attributes.length || !attributes.every(([name, value], n) => now[n]._value === value && now[n]._qualifiedName === name)) {
                const element = wrapperForImpl(node), then = new Map(attributes);
                for (const name of element.getAttributeNames()) if (!then.has(name)) element.removeAttribute(name);
                for (const [name, value] of then) if (element.getAttribute(name) !== value) element.setAttribute(name, value);
            }
            entry.attrVer = node._jeAttrVer || 0;
        }
        for (const [element, value, checked] of controls) {
            if (element.value !== value) element.value = value;
            if (element.checked !== checked) element.checked = checked;
        }
    };
}

/** The returned function makes the page what it is now: drawn, started, and never shown. It resolves to false if it cannot. */
export function rememberPage(h) {
    const { window, document } = h;
    const restores = [window, window.ApiClient, window.Dashboard, window.JEAdmin, window.navigator, window.console, window.URL, document].map(remember);
    const restoreDocument = rememberDocument(document);
    // The page's own checks, such as the look for changes every second.
    const checks = new Set(h.timers.intervals);
    // The page keeps the label of a Media Tags setting that tab saved, for good.
    let labelled = false;
    document.addEventListener('je-media-tags-store', ({ detail }) => { labelled ||= detail?.type === 'saved'; }, true);
    // The Media Tags and Docs tabs are drawn once, when they are first opened, and stay: such a page is not handed on.
    const once = ['media-tags', 'docs'].map(id => document.getElementById(id)).map(element => [element, element.innerHTML]);
    const reset = async () => {
        // The answers and host functions a test gave are gone first, so nothing it left waiting can use them.
        for (const restore of restores) restore();
        for (const name of Object.keys(h.answers)) h.answers[name] = undefined;
        // Someone else signs in, for whom there is nothing to read: work under way stops, and nothing is drawn or saved.
        Object.assign(h.identity, STRANGER);
        h.answers.getConfig = async () => { throw new Error('nothing to read between two tests'); };
        // Then what an administrator would do to get back to the start: close dialogs, end the search, go to the first tab.
        for (let open; (open = document.querySelector('.jea-dialog-backdrop'));) {
            document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            if (open.isConnected) open.remove();
        }
        const search = document.getElementById('settingsSearchInput');
        if (search.value) { search.value = ''; search.dispatchEvent(new window.Event('input', { bubbles: true })); }
        const tab = name => document.querySelector(`.jea-nav .jellyfin-tab-button[data-tab="${name}"]`);
        for (const { id } of document.querySelectorAll('.jellyfin-tab-content.jea-focused')) tab(id).click();
        tab('overview').click();
        document.activeElement?.blur?.();
        // Every timer the test left (toasts, highlights, debounces) runs out; meanwhile the page's own checks do nothing.
        h.timers.paused = checks;
        const { timeouts, intervals } = h.timers;
        const runOut = async () => {
            const end = clock.elapsed + 60_000;
            // (Two turns with nothing left: what the last timer resolved is done too.)
            for (let quiet = 0; quiet < 2 && clock.elapsed < end;) { await clock.turn(); quiet = timeouts.size || intervals.size > checks.size ? 0 : quiet + 1; }
        };
        h.show();
        await runOut();
        // Saves run one after the other. One more, with nothing to save, ends at once unless an earlier one never did.
        document.getElementById('JellyfinEnhancedForm').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        await runOut();
        const stuck = document.getElementById('jeUndoBtn').disabled;
        h.timers.paused = null;
        h.answers.getConfig = undefined;
        Object.assign(h.identity, DEFAULTS);
        // A search asks for the Media Tags tab too. Without the client it says so and keeps nothing else.
        const failed = document.querySelector('#media-tags > .je-tag-admin > .je-ta-wait[role=alert]');
        if (failed) document.getElementById('media-tags').innerHTML = once[0][1];
        // The page asks DoesTheDogDie to measure its usage once.
        const measured = h.calls.ajax.some(({ url }) => /ddd\/usage\?refresh/.test(url));
        if (stuck || labelled || h.waiting.size || measured || timeouts.size || intervals.size !== checks.size || once.some(([element, markup]) => element.innerHTML !== markup)) return false;
        for (const restore of restores) restore();
        clock.skip(10 * 60_000);                      // and what the page keeps for minutes (usage, connection tests) is out of date
        restoreDocument();
        for (const observer of h.observers) observer.takeRecords();
        window.sessionStorage.clear();
        window.localStorage.clear();
        window.history.replaceState(null, '', ADDRESS);
        return true;
    };
    reset.checks = checks;
    return reset;
}

/** All of a document that can be seen or read: every element with its attributes and state, and every text. */
function pageState(document) {
    const lines = [];
    (function add(node, path) {
        if (node.nodeType === 3) { if (node.data.trim()) lines.push(`${path} "${node.data.trim()}"`); return; }
        if (node.nodeType !== 1) return;
        const own = `${path}>${node.localName}${node.id ? '#' + node.id : ''}`;
        const state = ['value', 'checked', 'disabled', 'open', 'hidden'].filter(name => name in node).map(name => `.${name}=${node[name]}`);
        // In sets, such as classes, the order says nothing, and neither does an empty one.
        const attributes = [...node.attributes].map(({ name, value }) => `${name}=${name === 'class' ? value.split(/\s+/).sort().join(' ').trim() : name === 'data-dep-disabled' ? value.split(',').sort() : name === 'style' ? value.replace(/\s+|;\s*$/g, '') : value.trim().replace(/([?&][vt]=)\d{13}/, '$1now')}`);
        lines.push([own, ...attributes.filter(a => !/^(class|style)=$/.test(a)).sort(), ...state].join(' '));
        if (node.localName !== 'script' && node.localName !== 'style') for (const child of node.childNodes) add(child, own);
    })(document.documentElement, '');
    return lines;
}
/** What a test sees when it gets the page: the document, the address, what is stored and what was asked for. */
const stateOf = h => [...pageState(h.document), h.window.location.hash, JSON.stringify([...Object.entries(h.window.localStorage), ...Object.entries(h.window.sessionStorage)]),
    ...h.calls.ajax.map(({ type = 'GET', url }) => `request ${type} ${url}`).sort(), `${h.calls.gets} reads, ${h.calls.puts.length} writes`, ...h.logged];

export async function drawPage(start) {
    const h = bootGenerated(start);
    await h.ready();
    // It asked for the settings as it was drawn, before any test stored its own: the first show asks again.
    h.window.JEAdminStartup.settings = null;
    h.calls.gets = 0;
    await advance(1000);                              // what the start does late, such as reading the theme
    return h;
}
/** Shows the page with the answers and settings of one test (see sharePage). */
async function showPage(h, { saved = {}, prepare, wait = 40, ...answers }) {
    Object.assign(h.answers, answers);
    h.server.config = clone(saved);
    h.state.unread = false;
    h.logged.length = 0;
    Object.assign(h.calls, { puts: [], patches: [], gets: 0, ajax: [], xhr: 0, engineRequests: 0, loading: 0, hidden: 0 });
    prepare?.(h.window);
    h.show();
    await advance(wait);
}
/** Every line of its state that a new page shown the same way has more or less often. */
async function differencesFromNew(start, options, now) {
    const other = await drawPage(start);
    await showPage(other, options);
    const counts = new Map();
    for (const line of stateOf(other)) counts.set(line, (counts.get(line) ?? 0) - 1);
    for (const line of now) counts.set(line, (counts.get(line) ?? 0) + 1);
    other.close();
    return [...counts].filter(([, n]) => n).map(([line, n]) => `${n > 0 ? '+' : ''}${n} ${line}`.slice(0, 400));
}

/** Drawn pages parked cleanly between test files in the same worker, keyed by start configuration. */
const pooledPages = new Map();

/**
 * A settings page this file's tests hand on. Call it once, outside the tests; the function it returns gives a test the
 * page, shown with `saved` loaded.
 *
 * What the page asks only once, when it starts (usage/fields, locales, leaving-soon, the branding images), is answered
 * by `start` (options of bootGenerated); `h.started` are the calls it made then. A test of the start itself, one that
 * destroys the view, and one about settings or lists that do not come use bootGenerated.
 *
 * The returned function takes the test's context and its answers from the moment the page is shown: `saved`,
 * `getConfig`, `ajax`, `getJSON`, `getUsers`, `onPut` (see bootGenerated), `prepare(window)` for anything else to set
 * before the show, and `wait`, the virtual milliseconds after it. A test may ask again, for other settings.
 */
export function sharePage(start = {}, { poolKey = Object.keys(start).length === 0 ? 'bare' : null } = {}) {
    let current = null;
    const close = () => { current?.h.close(); current = null; };
    after(async () => {
        if (!current) return;
        if (poolKey && process.env.JE_ADMIN_PAGES !== 'new' && !pooledPages.has(poolKey)) {
            const ok = current.clean || await current.reset();
            if (ok) {
                current.lastDate = clock.dateNow();
                current.h.timers.suspend(current.reset.checks);
                current.clean = true;
                pooledPages.set(poolKey, current);
                current = null;
                return;
            }
        }
        close();
    });
    return async (t, options = {}) => {
        if (current?.user && current.user !== t) throw new Error('this page is still in use by another test');
        if (process.env.JE_ADMIN_PAGES === 'new') {
            close();
            if (poolKey && pooledPages.has(poolKey)) { pooledPages.get(poolKey).h.close(); pooledPages.delete(poolKey); }
        }
        if (current?.user !== t) t.after(() => {
            // The page of a failed test is not handed on.
            if (!t.passed) close(); else if (current) current.user = null;
        });
        if (!current && poolKey && pooledPages.has(poolKey)) {
            current = pooledPages.get(poolKey);
            pooledPages.delete(poolKey);
            const jump = current.lastDate + 10 * 60_000 - clock.dateNow();
            if (jump > 0) clock.skip(jump);
            current.h.timers.resume(current.reset.checks);
        }
        if (current && !current.clean && !await current.reset()) close();
        const used = current !== null;
        if (!used) {
            const h = await drawPage(start);
            h.started = { ...h.calls };
            current = { h, reset: rememberPage(h), clean: false, lastDate: 0 };
        }
        current.clean = false;
        current.user = t;
        const { h } = current;
        await showPage(h, options);
        if (h.waiting.size || h.state.unread) assert.ok(!used, 'settings or lists that do not come leave what the page knew before: this test needs a page of its own (bootGenerated)');
        const differences = async () => { const now = stateOf(h); return differencesFromNew(start, options, now); };
        if (process.env.JE_ADMIN_PAGES === 'check' && used) assert.deepEqual(await differences(), [], 'the page handed on differs from a new one');
        // A copy: what the test adds to it stays with the test.
        return { ...h, used, differencesFromNew: differences };
    };
}

/**
 * The page's document with every section drawn into it, without the page's own scripts: for tests of the sections and of
 * JEAdmin.load and collect, which set every value they look at. Call it once in a file, outside the tests; the function
 * it returns gives each test the same window. `placeholders` are the sections the document asked for.
 */
export function shareSections() {
    let drawn = null;
    after(() => { drawn?.window.close(); drawn = null; });
    return () => {
        if (drawn) return drawn;
        const { window } = new JSDOM(pageHtml(), { runScripts: 'outside-only' });
        evaluate(window, servedEngine());
        const placeholders = [...window.document.querySelectorAll('[data-je-section]')].map(element => element.getAttribute('data-je-section'));
        window.JEAdmin.mount(window.document, { shell: false });
        return (drawn = { window, document: window.document, JEAdmin: window.JEAdmin, placeholders });
    };
}
