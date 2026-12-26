import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'Jellyfin.Plugin.JellyfinEnhanced');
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

test('the engine escapes all five HTML characters in what it renders, dialogs included', (t) => {
    const { dom, doc, JEAdmin } = renderPage();
    t.after(() => dom.window.close());
    const text = `<i> & "a" 'b'`;
    const escaped = '&lt;i&gt; &amp; &quot;a&quot; &#039;b&#039;';
    const written = [];
    for (const name of ['innerHTML', 'outerHTML']) {
        const { get, set } = Object.getOwnPropertyDescriptor(dom.window.Element.prototype, name);
        Object.defineProperty(dom.window.Element.prototype, name, { configurable: true, get, set(html) { written.push(html); set.call(this, html); } });
    }
    const place = doc.body.appendChild(doc.createElement('div'));
    place.innerHTML = '<div data-je-section="escape-check"></div>';
    JEAdmin.define({ 'escape-check': { title: 'Check', items: [{ id: 'escapeCheck', type: 'text', prop: 'EscapeCheck', label: text, placeholder: text, attrs: { 'data-x': text } }] } });
    JEAdmin.mount(place, { shell: false });
    const control = doc.getElementById('escapeCheck');
    assert.deepEqual([control.placeholder, control.dataset.x], [text, text]);
    const section = written.find((html) => html.includes('id="escapeCheck"'));
    assert.equal(section.split(escaped).length - 1, 3, section);
    JEAdmin.confirm('message', text);
    assert.equal(written.at(-1).split(escaped).length - 1, 2, 'the title and the accessible name of the dialog');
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

// The per-user list drives the icon and the apply-to-all banner. It is generated from SettingsDefaults.Create and
// BuildHcDefaultSettings; this fails when either changed and scripts/generate_per_user_props.py was not run.
test('the per-user setting list matches what the server copies into every user', () => {
    const settings = readFileSync(join(root, 'Shared', 'Settings', 'SettingsDefaults.cs'), 'utf8');
    const defaults = readFileSync(join(root, 'Shared', 'HiddenContent', 'HiddenContentDefaults.cs'), 'utf8');
    const a = settings.indexOf('public static JellyfinEnhancedUserSettings Create()');
    const b = settings.indexOf('return defaultUserSettings;', a);
    const c = defaults.indexOf('public static HiddenContentSettings BuildHcDefaultSettings');
    const d = defaults.indexOf('\n        }\n', c);
    assert.ok(a >= 0 && b > a && c >= 0 && d > c, 'the SettingsDefaults.Create or BuildHcDefaultSettings block was not found');
    const expected = new Set([
        ...settings.slice(a, b).matchAll(/=\s*(?:string\.IsNullOrWhiteSpace\()?defaultConfig\.(\w+)/g),
        ...defaults.slice(c, d).matchAll(/=\s*src\.(\w+)/g)
    ].map((m) => m[1]));
    assert.ok(expected.size >= 98, `expected at least 98 per-user settings, found ${expected.size}`);
    assert.ok(expected.has('WatchProgressDefaultMode') && expected.has('WatchProgressTimeFormat'), 'a default with a fallback for a blank counts too');
    const generated = readFileSync(join(root, '..', 'client', 'src', 'admin', 'config', 'per-user-props.ts'), 'utf8');
    const actual = new Set([...generated.matchAll(/^\s+'(\w+)',?$/gm)].map((m) => m[1]));
    assert.deepEqual([...actual].sort(), [...expected].sort(), 'run: python scripts/generate_per_user_props.py');
    // The script the page runs carries the same list.
    const emitted = readFileSync(join(config, 'admin', 'per-user.js'), 'utf8');
    assert.deepEqual([...emitted.matchAll(/"(\w+)"/g)].map((m) => m[1]).sort(), [...expected].sort(), 'run: npm run client:build');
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
// The rewrite's page never makes a synchronous request (ADMIN-CONFIG-01): it reads the key with fetch and loads
// jeAdmin.js with a script element (client/src/admin/config/startup.ts), so the loader is awaited.
async function runLoader(t, { tagVersion, serverKey }) {
    const source = new JSDOM(readFileSync(join(config, 'configPage.html'), 'utf8')).window.document
        .querySelector('#JellyfinEnhancedPage > script').textContent;
    const tag = tagVersion ? `<script plugin="Jellyfin Enhanced" version="${tagVersion}"></script>` : '';
    const dom = new JSDOM(`<!doctype html><head>${tag}</head><body></body>`, { runScripts: 'outside-only' });
    t.after(() => dom.window.close());
    dom.window.console.warn = () => {};
    const urls = [];
    dom.window.ApiClient = { getUrl: (path, query) => (query ? `${path}?v=${query.v}` : path), getPluginConfiguration: async () => ({}) };
    dom.window.fetch = async (url) => {
        urls.push(url);
        if (url === '/JellyfinEnhanced/cache-key' && serverKey === null) throw new Error('offline');
        return { status: 200, text: async () => (url === '/JellyfinEnhanced/cache-key' ? serverKey : '') };
    };
    dom.window.eval(source);
    for (let i = 0; i < 10 && !dom.window.document.querySelector('link[rel="stylesheet"]'); i++) await new Promise(r => dom.window.setTimeout(r, 0));
    urls.push(dom.window.document.querySelector('link[rel="stylesheet"]').getAttribute('href'));
    for (const script of dom.window.document.head.querySelectorAll('script[src]')) urls.push(script.getAttribute('src'));
    return { urls, window: dom.window };
}

test('the page asks for the running build\'s assets when the tab\'s script tag is from before an update (#1150)', async (t) => {
    const { urls, window } = await runLoader(t, { tagVersion: '12.18.0.0-1', serverKey: '12.19.0.0-2' });
    assert.ok(urls.includes('/JellyfinEnhanced/Configuration/jeAdmin.js?v=12.19.0.0-2'));
    assert.ok(urls.includes('/JellyfinEnhanced/Configuration/jeAdmin.css?v=12.19.0.0-2'));
    // The Media Tags tab loads its files with this same value.
    assert.equal(window.jeCssVersion, '12.19.0.0-2');
});

test('without a cache key from the server the assets still carry a ?v=', async (t) => {
    const tagged = await runLoader(t, { tagVersion: '12.18.0.0-1', serverKey: null });
    assert.equal(tagged.window.jeCssVersion, '12.18.0.0-1');
    const bare = await runLoader(t, { serverKey: null });
    assert.match(bare.window.jeCssVersion, /^\d+$/);
    assert.ok(bare.urls.includes(`/JellyfinEnhanced/Configuration/jeAdmin.js?v=${bare.window.jeCssVersion}`));
    const html = await runLoader(t, { tagVersion: '12.18.0.0-1', serverKey: '<!DOCTYPE html><title>Sign in</title>' });
    assert.equal(html.window.jeCssVersion, '12.18.0.0-1');
});

test('only one copy of the page keeps its content when jellyfin-web holds several', (t) => {
    const source = new JSDOM(readFileSync(join(config, 'configPage.html'), 'utf8')).window.document
        .querySelector('#JellyfinEnhancedPage > script').textContent;
    const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
    t.after(() => dom.window.close());
    const { document } = dom.window;
    dom.window.ApiClient = { getUrl: (path) => path, getPluginConfiguration: async () => ({}) };
    // The rewrite reads the cache key with fetch (ADMIN-CONFIG-01: no synchronous request).
    dom.window.fetch = async () => ({ status: 404, text: async () => '' });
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

// Upstream 89b776d1: a listener on document acts only while its copy of the page is the live one.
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

// The rewrite's page modules (client/src/admin/config/page/*.ts, one set per copy of the page, released when
// jellyfin-web destroys that view) listen on document through JEAdmin.onDocument. The engine's own listeners
// (engine/*.ts) belong to its current mount, which a later mount disposes, so they need no copy check.
test('no settings page module adds a document listener of its own', () => {
    const dir = join(root, '..', 'client', 'src', 'admin', 'config', 'page');
    const lines = readdirSync(dir).filter((f) => f.endsWith('.ts'))
        .flatMap((f) => readFileSync(join(dir, f), 'utf8').split('\n').filter((line) => line.includes('document.addEventListener(')));
    // The one left removes itself again: the timing editor's Escape key.
    assert.deepEqual(lines.map((l) => l.trim()).filter((l) => !l.includes('onKey')), []);
});
