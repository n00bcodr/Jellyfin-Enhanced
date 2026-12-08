import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'Jellyfin.Plugin.JellyfinEnhanced');
const config = join(root, 'Configuration');

// The admin config page as the browser builds it: configPage.html plus every schema section rendered into its placeholder.
function renderPage() {
    const dom = new JSDOM(readFileSync(join(config, 'configPage.html'), 'utf8'), { runScripts: 'outside-only' });
    dom.window.eval(readFileSync(join(config, 'jeAdmin.js'), 'utf8'));
    const files = readdirSync(join(config, 'admin')).filter((f) => f.endsWith('.js')).sort();
    for (const name of files) dom.window.eval(readFileSync(join(config, 'admin', name), 'utf8'));
    const placeholders = [...dom.window.document.querySelectorAll('[data-je-section]')].map((e) => e.getAttribute('data-je-section'));
    dom.window.JEAdmin.mount(dom.window.document, { shell: false });
    return { dom, doc: dom.window.document, JEAdmin: dom.window.JEAdmin, placeholders };
}

test('every section placeholder has a definition and every definition has a placeholder', (t) => {
    const { dom, JEAdmin, placeholders } = renderPage();
    t.after(() => dom.window.close());
    const defined = Object.keys(JEAdmin.sections);
    assert.deepEqual(placeholders.filter((k) => !defined.includes(k)), [], 'placeholder with no definition');
    assert.deepEqual(defined.filter((k) => !placeholders.includes(k)), [], 'definition with no placeholder');
    assert.equal(new Set(placeholders).size, placeholders.length, 'a section is placed twice');
});

test('the rendered page has no duplicate ids, no leftover placeholders and no Jellyfin emby elements', (t) => {
    const { dom, doc } = renderPage();
    t.after(() => dom.window.close());
    const seen = new Map();
    doc.querySelectorAll('[id]').forEach((el) => seen.set(el.id, (seen.get(el.id) || 0) + 1));
    assert.deepEqual([...seen].filter(([, n]) => n > 1).map(([id]) => id), []);
    assert.equal(doc.querySelectorAll('[data-je-section]').length, 0);
    assert.equal(doc.querySelectorAll('[is^="emby-"]').length, 0);
});

test('every schema field renders its control, and toggles render as switches', (t) => {
    const { dom, doc, JEAdmin } = renderPage();
    t.after(() => dom.window.close());
    const missing = [];
    const walk = (items) => items.forEach((i) => {
        if (i.type === 'group') return walk(i.items);
        if (i.id && !['note', 'html', 'custom'].includes(i.type) && !doc.getElementById(i.id)) missing.push(i.id);
        if (i.type === 'toggle') assert.equal(doc.getElementById(i.id)?.type, 'checkbox', i.id);
    });
    Object.values(JEAdmin.sections).forEach((s) => walk(s.items || s.fields || []));
    assert.deepEqual(missing, []);
});

test('load and collect round-trip a section without touching its manual fields', (t) => {
    const { dom, doc, JEAdmin } = renderPage();
    t.after(() => dom.window.close());
    JEAdmin.load({ ShowFileSizes: true, WatchProgressDefaultMode: 'time', UseIcons: false, IconStyle: 'mui' });
    assert.equal(doc.getElementById('showFileSizes').checked, true);
    assert.equal(doc.getElementById('watchProgressDefaultMode').value, 'time');
    assert.equal(doc.getElementById('useIcons').checked, false);
    const out = JEAdmin.collect({ Untouched: 'kept' });
    assert.equal(out.ShowFileSizes, true);
    assert.equal(out.WatchProgressDefaultMode, 'time');
    assert.equal(out.UseIcons, false);
    assert.equal(out.IconStyle, 'mui');
    assert.equal(out.Untouched, 'kept');
});

// The Tag Prefix field suggests the server default; emptying it must save that same prefix, or the next sync
// writes a second set of tags under a prefix nobody chose and the details-page tag links stop matching.
test('an emptied arr Tag Prefix saves the prefix the field suggests, which is the server default', (t) => {
    const serverDefault = /ArrTagsPrefix = "([^"]*)";/.exec(readFileSync(join(config, 'PluginConfiguration.cs'), 'utf8'))[1];
    const { dom, doc, JEAdmin } = renderPage();
    t.after(() => dom.window.close());
    JEAdmin.load({ ArrTagsPrefix: 'Mine: ' });
    const field = doc.getElementById('arrTagsPrefix');
    assert.equal(field.value, 'Mine: ');
    assert.equal(JEAdmin.collect({}).ArrTagsPrefix, 'Mine: ', 'a chosen prefix is kept');
    field.value = '';
    assert.equal(field.placeholder, serverDefault);
    assert.equal(JEAdmin.collect({}).ArrTagsPrefix, serverDefault);
    JEAdmin.load({ ArrTagsPrefix: '' });
    assert.equal(field.value, serverDefault, 'a stored empty prefix shows as the default it is saved as');
});

// The per-user list drives the icon and the apply-to-all banner. It is generated from the controller; this fails when the
// controller changed and scripts/generate_per_user_props.py was not run.
test('the per-user setting list matches the controller', () => {
    const controller = readFileSync(join(root, 'Controllers', 'JellyfinEnhancedController.cs'), 'utf8');
    const a = controller.indexOf('[HttpPost("reset-all-users-settings")]');
    const b = controller.indexOf('Reset settings for', a);
    const c = controller.indexOf('private static HiddenContentSettings BuildHcDefaultSettings');
    const d = controller.indexOf('[HttpPost', c);
    const expected = new Set([
        ...controller.slice(a, b).matchAll(/=\s*defaultConfig\.(\w+)/g),
        ...controller.slice(c, d).matchAll(/=\s*src\.(\w+)/g)
    ].map((m) => m[1]));
    const generated = readFileSync(join(config, 'admin', 'per-user.js'), 'utf8');
    const actual = new Set([...generated.matchAll(/^\s+'(\w+)',?$/gm)].map((m) => m[1]));
    assert.deepEqual([...actual].sort(), [...expected].sort(), 'run: python scripts/generate_per_user_props.py');
});

test('per-user settings show the personal-copy icon', (t) => {
    const { dom, doc, JEAdmin } = renderPage();
    t.after(() => dom.window.close());
    const row = doc.getElementById('showFileSizes').closest('.jea-row');
    assert.ok(row.querySelector('.jea-badge'), 'showFileSizes is per-user');
    assert.equal(doc.getElementById('DefaultLanguage').closest('.jea-row').querySelector('.jea-badge') !== null, true);
    assert.equal(doc.getElementById('useIcons').closest('.jea-row').querySelector('.jea-badge'), null);
    assert.ok(JEAdmin.sections['ui-preferences']);
});

test('a linked copy (Services tab) follows its original in both directions', (t) => {
    const dom = new JSDOM(readFileSync(join(config, 'configPage.html'), 'utf8'), { runScripts: 'outside-only' });
    t.after(() => dom.window.close());
    dom.window.eval(readFileSync(join(config, 'jeAdmin.js'), 'utf8'));
    for (const name of readdirSync(join(config, 'admin')).filter((f) => f.endsWith('.js')).sort()) dom.window.eval(readFileSync(join(config, 'admin', name), 'utf8'));
    dom.window.JEAdmin.mount(dom.window.document); // full mount: wires the copies
    const doc = dom.window.document;
    const original = doc.getElementById('doesTheDogDieApiKey');
    const copy = doc.getElementById('doesTheDogDieApiKey--mirror');
    assert.ok(original && copy, 'both exist with distinct ids');
    let seen = 0;
    original.addEventListener('input', () => { seen++; });
    copy.value = 'abc';
    copy.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    assert.equal(original.value, 'abc');
    assert.equal(seen, 1, 'the original handlers still run');
    original.value = 'xyz';
    original.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    assert.equal(copy.value, 'xyz');
    const toggle = doc.getElementById('mdblistRatingsEnabled--mirror');
    toggle.checked = true;
    toggle.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.equal(doc.getElementById('mdblistRatingsEnabled').checked, true);
});

test('linked copies show the analytics icon like their originals', (t) => {
    const { dom, doc, JEAdmin } = renderPage();
    t.after(() => dom.window.close());
    JEAdmin.markAnalytics(['MdblistRatingsEnabled', 'MdblistRatingsShowPercentSymbol']);
    const icon = (id) => doc.getElementById(id).closest('.jea-row, label').querySelector('.jea-analytics');
    for (const id of ['mdblistRatingsEnabled', 'mdblistRatingsShowPercentSymbol']) {
        assert.ok(icon(id), id);
        assert.ok(icon(id + '--mirror'), id + '--mirror');
    }
    assert.equal(icon('mdblistRatingsScale--mirror'), null);
});

// Runs the page's head loader and returns the URLs it asked for. serverKey null means the cache-key request fails.
function runLoader(t, { tagVersion, serverKey }) {
    const source = new JSDOM(readFileSync(join(config, 'configPage.html'), 'utf8')).window.document
        .querySelector('#JellyfinEnhancedPage > script').textContent;
    const tag = tagVersion ? `<script plugin="Jellyfin Enhanced" version="${tagVersion}"></script>` : '';
    const dom = new JSDOM(`<!doctype html><head>${tag}</head><body></body>`, { runScripts: 'outside-only' });
    t.after(() => dom.window.close());
    dom.window.console.warn = () => {};
    const urls = [];
    dom.window.ApiClient = { getUrl: (path, query) => (query ? `${path}?v=${query.v}` : path) };
    dom.window.XMLHttpRequest = class {
        open(method, url) { this.url = url; urls.push(url); }
        send() {
            const isKey = this.url === '/JellyfinEnhanced/cache-key';
            if (isKey && serverKey === null) throw new Error('offline');
            this.status = 200;
            this.responseText = isKey ? serverKey : '';
        }
    };
    dom.window.eval(source);
    urls.push(dom.window.document.querySelector('link[rel="stylesheet"]').getAttribute('href'));
    return { urls, window: dom.window };
}

test('the page asks for the running build\'s assets when the tab\'s script tag is from before an update (#1150)', (t) => {
    const { urls, window } = runLoader(t, { tagVersion: '12.18.0.0-1', serverKey: '12.19.0.0-2' });
    assert.ok(urls.includes('/JellyfinEnhanced/Configuration/jeAdmin.js?v=12.19.0.0-2'));
    assert.ok(urls.includes('/JellyfinEnhanced/Configuration/jeAdmin.css?v=12.19.0.0-2'));
    // The Media Tags tab loads its files with this same value.
    assert.equal(window.jeCssVersion, '12.19.0.0-2');
});

test('without a cache key from the server the assets still carry a ?v=', (t) => {
    const tagged = runLoader(t, { tagVersion: '12.18.0.0-1', serverKey: null });
    assert.equal(tagged.window.jeCssVersion, '12.18.0.0-1');
    const bare = runLoader(t, { serverKey: null });
    assert.match(bare.window.jeCssVersion, /^\d+$/);
    assert.ok(bare.urls.includes(`/JellyfinEnhanced/Configuration/jeAdmin.js?v=${bare.window.jeCssVersion}`));
    const html = runLoader(t, { tagVersion: '12.18.0.0-1', serverKey: '<!DOCTYPE html><title>Sign in</title>' });
    assert.equal(html.window.jeCssVersion, '12.18.0.0-1');
});

// Runs the loader at the bottom of the page, which fetches and runs the page script.
function runPageLoader(t, respond) {
    const parsed = new JSDOM(readFileSync(join(config, 'configPage.html'), 'utf8')).window.document;
    const source = [...parsed.querySelectorAll('#JellyfinEnhancedPage > script')].at(-1).textContent;
    const dom = new JSDOM('<!doctype html><body><div data-je-config-page><form></form></div></body>', { runScripts: 'dangerously' });
    t.after(() => dom.window.close());
    dom.window.console.error = () => {};
    const urls = [];
    dom.window.jeCssVersion = '12.19.0.0-2';
    dom.window.ApiClient = { getUrl: (path, query) => `${path}?v=${query.v}` };
    dom.window.XMLHttpRequest = class {
        open(method, url) { urls.push(url); }
        send() { Object.assign(this, respond()); }
    };
    dom.window.eval(source);
    return { urls, window: dom.window };
}

test('the page runs the page script served for the running build', (t) => {
    const { urls, window } = runPageLoader(t, () => ({ status: 200, responseText: 'window.jeRan = true;' }));
    assert.deepEqual(urls, ['/JellyfinEnhanced/Configuration/page.js?v=12.19.0.0-2']);
    assert.equal(window.jeRan, true);
    assert.equal(window.document.querySelector('[role="alert"]'), null);
});

test('a page script that cannot be loaded is reported and the bare form is not submitted', (t) => {
    for (const respond of [() => ({ status: 404, responseText: 'no' }), () => { throw new Error('offline'); }]) {
        const { window } = runPageLoader(t, respond);
        assert.match(window.document.querySelector('[role="alert"]').textContent, /Reload the page/);
        const submit = new window.Event('submit', { bubbles: true, cancelable: true });
        window.document.querySelector('form').dispatchEvent(submit);
        assert.equal(submit.defaultPrevented, true);
    }
});

test('a listener on document acts only while its copy of the page is the live one', (t) => {
    const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
    t.after(() => dom.window.close());
    const { window } = dom;
    const { document } = window;
    window.eval(readFileSync(join(config, 'jeAdmin.js'), 'utf8'));
    const heard = [];
    const add = (name) => {
        document.querySelectorAll('#JellyfinEnhancedPage').forEach((old) => old.removeAttribute('id'));
        const copy = document.createElement('div');
        copy.id = 'JellyfinEnhancedPage';
        document.body.appendChild(copy);
        window.JEAdmin.onDocument('click', () => heard.push(name));
        return copy;
    };
    const click = () => { heard.length = 0; document.body.click(); return [...heard]; };
    const first = add('first');
    const second = add('second');
    first.jeParked = true;
    assert.deepEqual(click(), ['second']);
    first.jeParked = null;
    second.jeParked = true;
    assert.deepEqual(click(), ['first']);
    first.remove();
    assert.deepEqual(click(), []);
});

test('no settings page script adds a lasting document listener of its own', () => {
    const own = (file) => readFileSync(join(config, file), 'utf8').split('\n').filter((line) => line.includes('document.addEventListener('));
    // The two left remove themselves again: the dialog's and the panel preview's Escape key.
    const lines = [...readdirSync(join(config, 'page')).filter((f) => f.endsWith('.js')).map((f) => `page/${f}`), 'admin/sections.js', 'jeAdmin.js'].flatMap(own);
    assert.deepEqual(lines.map((l) => l.trim()).filter((l) => !l.includes('onKey') && !l.includes('copy.isConnected')), []);
});

test('only one copy of the page keeps its content when jellyfin-web holds several', (t) => {
    const source = new JSDOM(readFileSync(join(config, 'configPage.html'), 'utf8')).window.document
        .querySelector('#JellyfinEnhancedPage > script').textContent;
    const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
    t.after(() => dom.window.close());
    const { document } = dom.window;
    dom.window.ApiClient = { getUrl: (path) => path };
    dom.window.XMLHttpRequest = class { open() {} send() { this.status = 404; this.responseText = ''; } };
    // jellyfin-web appends the page, then runs its head script.
    const load = (name) => {
        const page = document.createElement('div');
        page.id = 'JellyfinEnhancedPage';
        page.setAttribute('data-je-config-page', '');
        page.innerHTML = `<input id="showFileSizes" value="${name}">`;
        document.body.appendChild(page);
        dom.window.eval(source);
        return page;
    };
    const live = () => [...document.querySelectorAll('#showFileSizes')].map((e) => e.value);
    const first = load('first');
    const second = load('second');
    assert.deepEqual(live(), ['second']);
    assert.equal(document.querySelectorAll('#JellyfinEnhancedPage').length, 1);
    assert.equal(first.isConnected, true, 'jellyfin-web removes the element itself later');
    // Going back: jellyfin-web restores the earlier view.
    first.dispatchEvent(new dom.window.CustomEvent('viewbeforeshow'));
    assert.deepEqual(live(), ['first']);
    assert.equal(first.id, 'JellyfinEnhancedPage');
    second.dispatchEvent(new dom.window.CustomEvent('viewbeforeshow'));
    assert.deepEqual(live(), ['second']);
});
