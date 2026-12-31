// The Media Tags tab of the schema-driven configuration page: the real page (configPage.html markup and script,
// jeAdmin.js, Configuration/admin/*.js) and the real tab (js/enhanced/admintags/ with every section module) in one
// browser realm, over a mocked server that answers the whole-configuration PUT and the field patch as the plugin does.
// It checks how the tab opens (lazily, in place, from links and addresses), the sidebar, and that the page's own
// whole-configuration writes and the tab's field saves never undo each other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { createApiClient, createHarness, jsRoot } from '../../../helpers/harness.mjs';
import { BASE, catalog, endView, keepSections, serverPatch } from '../../../helpers/admin-tags-page.mjs';
import { servedEngine } from '../../../helpers/admin-config-page.mjs';
import { sharedWindow } from '../../../helpers/shared-window.mjs';
import { advance, settle, until as eventually } from '../../../helpers/runtime/clock.mjs';
import { evaluate } from '../../../helpers/runtime/scripts.mjs';

const config = resolve(jsRoot, '../Configuration');
const html = readFileSync(join(config, 'configPage.html'), 'utf8');
const PAGE_SCRIPT = html.slice(html.lastIndexOf('<script>') + '<script>'.length, html.lastIndexOf('</script>'));
// The page as it is put into the document. Its script does not run from there (boot() runs it), so its element stays empty.
const MARKUP = html.slice(html.indexOf('<div class="page'), html.lastIndexOf('</body>')).replace(PAGE_SCRIPT, () => '');
// Drawing the form is most of what a visit costs, and most tests here never load or save it: their page has only the cards
// the page script cannot start without, Apply all plugin settings, the first Display cards, and no documentation frame.
// JE_TEST_WHOLE_ADMIN_PAGE=1 gives every test the whole form, to show that no result depends on it.
const FORM_CARDS = ['overview-actions', 'ui-preferences', 'seerr-connection', 'seerr-sync', 'seerr-users', 'arr-sonarr', 'arr-radarr', 'elsewhere-tmdb', 'extras-metadata-icons', 'maintenance', 'keyboard'];
const SMALL_MARKUP = MARKUP.replace(/<iframe id="docsFrame"[^>]*><\/iframe>/, '')
  .replace(/<div data-je-section="([^"]*)"><\/div>/g, (card, name) => (FORM_CARDS.includes(name) ? card : ''));
const DEFAULTS = JSON.parse(readFileSync(resolve(jsRoot, '../../docs/advanced/config-flag-groups.json'), 'utf8')).defaults;
const PAGE_URL = 'http://jellyfin.test/web/index.html#/configurationpage?name=Jellyfin%20Enhanced';
const SECTIONS = ['overview', 'layout', 'groups', 'rules', 'colours', 'badges', 'server'];

const clone = (v) => structuredClone(v);
/** The settings search runs this long after the last keystroke (upstream 1952fa31; 150 ms before). */
const SEARCH_DEBOUNCE = 50;

/** The JE client bundle the dashboard runs, then (unless lazy) the tab's own modules. */
function openDashboard({ lazy = false, script } = {}) {
  const h = createHarness({
    // The page's own fetches (branding status, the locale list): answered empty. The tab's files are only fetched past what the browser has kept.
    fetch: async (address, request) => { const file = /\/js\/(enhanced\/admintags\/[^?]+)/.exec(address)?.[1]; if (file) script?.(file, address, request?.cache === 'reload'); return ({ ok: true, status: 200, json: async () => ({}), text: async () => '' }); },
    JE: { t: (key, params) => (params ? `${key}:${Object.values(params).join('|')}` : key), pluginConfig: {}, currentSettings: {} },
  });
  const { window } = h;
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  window.scrollTo = () => {};
  window.Element.prototype.scrollIntoView = function () {};
  window.HTMLCanvasElement.prototype.getContext = () => ({ fillStyle: '#000000' });
  window.jeCdnUrl = (p) => `http://jellyfin.test/JellyfinEnhanced/cdn/${p}`;
  for (const file of ['core/ui-kit.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'core/tag-look.js', 'tags/rating-sources.js', 'enhanced/settingspanel/ui-panel-tag-editor.js']) h.load(file);
  h.JE.escapeHtml = h.JE.core.ui.escapeHtml;
  if (!lazy) {
    h.load('enhanced/admintags/admin-tags.js');
    for (const file of h.JE.adminTags.SECTION_FILES) h.load(`enhanced/admintags/${file}`);
  }
  h.JE.internals ||= {};
  h.JE.internals.enhancedUi ||= {};
  return h;
}

/** Jellyfin's dashboard stays one document: the page is opened in it anew, by a new session, for each test. */
const dashboard = sharedWindow({ open: () => openDashboard() });
let views = 0;

/** The mocked server's answers; every write is recorded in `calls`. */
const serverClient = ({ server, calls, patch, settings, whatsNew }) => ({
    // Jellyfin's real ApiClient rejects an empty URL name (as the harness does).
    getUrl: (path, query) => {
      if (!path) throw new Error('Url name cannot be empty');
      return `http://jellyfin.test/${path.replace(/^\//, '')}${query ? `?${new URLSearchParams(query)}` : ''}`;
    },
    getPluginConfiguration: async () => clone(server),
    updatePluginConfiguration: async (id, body) => {
      calls.push({ kind: 'put', body: clone(body) });
      Object.keys(server).forEach((k) => delete server[k]);
      Object.assign(server, clone(body));
      return {};
    },
    ajax: async (request) => {
      const path = new URL(request.url).pathname;
      const body = typeof request.data === 'string' ? (() => { try { return JSON.parse(request.data); } catch { return request.data; } })() : request.data;
      if (request.type === 'POST' && path.endsWith('/JellyfinEnhanced/admin/configuration')) {
        calls.push({ kind: 'patch', body: clone(body) });
        return (patch || ((b) => serverPatch(server, b)))(body, server);
      }
      // The main page saves each change through admin/settings.
      if (request.type === 'POST' && path.endsWith('/JellyfinEnhanced/admin/settings')) {
        calls.push({ kind: 'settings', body: clone(body) });
        await settings?.(body);
        Object.assign(server, clone(body.Changes));
        return { values: clone(body.Changes) };
      }
      if (request.type === 'POST') {
        calls.push({ kind: 'post', path, body });
        if (path.endsWith('/apply-user-settings')) return { applied: (body.properties || []).length, userCount: 1, unsupported: [] };
        return {};
      }
      if (path.endsWith('/tag-cache/summary')) return { enabled: true, entries: 12, lastModified: 0, rebuilding: false };
      if (path.endsWith('/tag-styles/catalog')) return catalog;
      if (path.endsWith('/Localization/Cultures')) return [{ TwoLetterISOLanguageName: 'en', DisplayName: 'English' }];
      if (path.endsWith('/tag-styles')) return {};
      if (whatsNew && path.endsWith('/JellyfinEnhanced/whats-new')) return clone(whatsNew);
      // Lists (plugins, users, libraries) come back empty; everything else as an empty object.
      return request.type === 'GET' || !request.type ? [] : {};
    },
    getJSON: async () => [],
    fetch: async () => ({}),
    serverAddress: () => 'http://jellyfin.test',
    getCurrentUser: async () => ({ Id: 'user-a', Policy: { IsAdministrator: true } }),
    getUsers: async () => [],
    getServerConfiguration: async () => ({}),
    getInstalledPlugins: async () => [],
    getPluginConfigurationPages: async () => [],
    getPlugins: async () => [],
});

/**
 * Open the configuration page with the Media Tags tab available. A second page of the same test replaces the first.
 * @param {import('node:test').TestContext} t
 * @param {{url?: string, config?: object, patch?: Function, settings?: Function, lazy?: boolean, session?: Object<string, string>, whatsNew?: object, loader?: object, script?: Function, sections?: string[]|null, wholeForm?: boolean}} [options]
 *   patch(body, server): the field patch's answer (default: the plugin's).
 *   settings(body): awaited before the main page's own save is stored.
 *   lazy: the tab's scripts load only when the page asks for them, as in production (default: already loaded).
 *   session: sessionStorage entries the browser kept (the tab shown last).
 *   whatsNew: what GET whats-new answers (default: nothing new).
 *   loader: the component-group loader (JE.loader) the page finds; none by default.
 *   script(file, address, past): how a lazy tab's script (and its stylesheet, 'admin-tags.css') is answered: 'page' (a proxy's web page, with success), 'refused' (one that
 *     says nosniff: the browser does not run it), 'other' (the server runs another
 *     build and sends its stand-in), or as it should be. `past`: only fetched, past the browser's copy; the answer to that is not used.
 *   sections: the tab's cards this test concerns (keepSections; null: all of them). A lazy tab has all of them.
 *   wholeForm: the page's form has all its cards, for a test that loads or saves the configuration (default: FORM_CARDS).
 */
function boot(t, { url = PAGE_URL, config: extra = {}, patch, settings, lazy = false, session = {}, whatsNew, loader, script, sections = ['overview', 'layout-display'], wholeForm = false } = {}) {
  const server = clone({ ...DEFAULTS, ...BASE, ...extra });
  const calls = [];
  const h = lazy ? openDashboard({ lazy, script }) : dashboard(t);
  const { window, document } = h;
  if (!lazy) keepSections(h, sections);
  window.ApiClient = createApiClient(serverClient({ server, calls, patch, settings, whatsNew }));
  window.Dashboard = { showLoadingMsg() {}, hideLoadingMsg() {}, processPluginConfigurationUpdateResult() {}, alert() {}, confirm() {}, navigate() {} };
  // The tab opens the section an address names once per address, so no two pages have the same one.
  window.history.replaceState(null, '', url === PAGE_URL ? url : `${url}&view=${++views}`);
  document.body.innerHTML = wholeForm || process.env.JE_TEST_WHOLE_ADMIN_PAGE === '1' ? MARKUP : SMALL_MARKUP;
  // The page's network-dependent diagnostics (no plugins, no Seerr) may log; the tab's own errors may not.
  h.allowConsoleError(/^\[JE\]/);
  // The tab's stylesheet is in place; scripts the tab asks for are already loaded (report them as loaded).
  const css = document.createElement('link');
  css.id = 'jeTagAdminCss';
  if (!script) document.head.appendChild(css);
  for (const [key, value] of Object.entries(session)) window.sessionStorage.setItem(key, value);
  const append = document.head.appendChild.bind(document.head);
  document.head.appendChild = (node) => {
    const r = append(node);
    if (script && node.id === 'jeTagAdminCss') window.setTimeout(() => (script('admin-tags.css', node.href) === 'page' ? node.onerror() : node.onload()), 0); // A page is no stylesheet.
    if (node.tagName !== 'SCRIPT') return r;
    // Lazy: the script the page appends is evaluated now (admin-tags.js, then each section module), then reports loaded.
    const src = lazy && /\/js\/(enhanced\/admintags\/[\w/.-]+\.js)/.exec(node.src || '');
    window.setTimeout(() => {
      const answer = src && script?.(src[1], node.src);
      if (answer === 'other') window.__JE_OTHER_BUILD = '99.0';
      else if (src && !['page', 'refused'].includes(answer)) h.load(src[1]);
      if (answer === 'refused') node.onerror(); else if (node.onload) node.onload();
    }, 0);
    return r;
  };
  if (loader) h.JE.loader = loader;
  // The configuration page: its engine with its section definitions, then its own script, as on every visit.
  evaluate(window, servedEngine());
  window.JEAdmin.confirm = async () => true;
  window.JEAdmin.alert = async () => {};
  evaluate(window, PAGE_SCRIPT);
  const page = document.getElementById('JellyfinEnhancedPage');
  const tab = document.getElementById('media-tags');
  const root = tab.querySelector('.je-tag-admin');
  /** The visit ends: Jellyfin destroys the view, and with it everything the page listens to. */
  t.after(async () => {
    await settle();                                   // a link the test followed last changes the address now, not on the next page
    page.dispatchEvent(new window.Event('viewdestroy'));
    await endView(h);
    delete document.head.appendChild;
    css.remove();
    if (lazy) h.close();
  });
  /** Wait until the tab is drawn (or `fn` holds). */
  const until = (fn = () => root.querySelector('.je-ta-tabs'), what = 'the Media Tags tab drew') => eventually(fn, what);
  const change = (el, value) => {
    assert.ok(el, 'control exists');
    if (el.type === 'checkbox') el.checked = value === undefined ? !el.checked : value; else el.value = value;
    el.dispatchEvent(new window.Event('change', { bubbles: true }));
  };
  const tabButton = (id) => document.querySelector(`.jellyfin-tab-button[data-tab="${id}"]`);
  return { ...h, server, calls, page, tab, root, settle, until, change, tabButton, form: document.getElementById('JellyfinEnhancedForm') };
}

test('the tab: after the form, between Display and Elsewhere in the sidebar with its sections, drawn the first time it opens', async (t) => {
  const h = boot(t, { wholeForm: true });
  const { document } = h;
  await h.settle();
  assert.equal(h.tab.closest('form'), null, 'not part of the form its saves read');
  assert.equal(h.form.compareDocumentPosition(h.tab) & h.window.Node.DOCUMENT_POSITION_FOLLOWING, h.window.Node.DOCUMENT_POSITION_FOLLOWING);
  const order = Array.from(document.querySelectorAll('.jea-nav .jellyfin-tab-button'), (b) => b.dataset.tab);
  assert.deepEqual(order.slice(order.indexOf('display'), order.indexOf('display') + 3), ['display', 'media-tags', 'elsewhere']);
  const leaves = Array.from(document.querySelectorAll('[data-je-mt-tree] .jea-nav-leaf'));
  assert.deepEqual(leaves.map((a) => a.dataset.jeMtSection), SECTIONS);
  assert.equal(h.tabButton('media-tags').nextElementSibling, document.querySelector('[data-je-mt-tree]'));
  assert.match(leaves[2].getAttribute('href'), /#\/configurationpage\?name=Jellyfin%20Enhanced&jeSection=media-tags&tab=groups$/);
  // Not drawn (no settings requested) until it opens.
  assert.equal(h.root.querySelector('.je-ta-tabs'), null);
  assert.equal(h.calls.length, 0);

  h.tabButton('media-tags').click();
  await h.until();
  assert.ok(h.page.classList.contains('je-mt-active'), 'the page knows the tab is shown (refresh hint)');
  assert.ok(h.tab.classList.contains('active'));
  assert.equal(h.root.querySelector('.je-ta-back'), null, 'no way "back": it is the page');
  // A sidebar section opens it there and is marked.
  leaves[3].click();
  await h.settle();
  assert.equal(h.root.dataset.tab, 'rules');
  assert.deepEqual(leaves.filter((a) => a.classList.contains('on')).map((a) => a.dataset.jeMtSection), ['rules']);
  assert.equal(leaves[3].getAttribute('aria-current'), 'true');
  // The tab's own tabs mark the sidebar too.
  h.root.querySelector('#jeTaTab-colours').click();
  assert.deepEqual(leaves.filter((a) => a.classList.contains('on')).map((a) => a.dataset.jeMtSection), ['colours']);
  // Another tab: the page leaves Media Tags mode; coming back keeps the section.
  h.tabButton('display').click();
  await h.settle();
  assert.equal(h.page.classList.contains('je-mt-active'), false);
  h.tabButton('media-tags').click();
  await h.settle();
  assert.equal(h.root.dataset.tab, 'colours');
});

test('the tab: modules loaded before a plugin update ask for a page reload instead of drawing the old editor (#1150)', async (t) => {
  const h = boot(t);
  h.expectConsoleError(/the Media Tags tab failed to load/);
  // The modules are in memory, loaded under another build's key.
  h.window.jeAdminTagsKey = '12.18.0.0-1';
  h.window.jeCssVersion = '12.19.0.0-2';
  h.tabButton('media-tags').click();
  await h.until(() => h.root.querySelector('[role=alert]'), 'the tab said it is outdated');
  assert.match(h.root.querySelector('[role=alert]').textContent, /was updated since this browser tab was opened/);
  assert.equal(h.root.querySelector('[data-je-mt-retry]').textContent, 'Reload');
  assert.equal(h.root.querySelector('.je-ta-tabs'), null);
});

test('addresses open the tab at their section: the tab\'s own, older jeSection ids, and tab= for any tab', async (t) => {
  const groups = boot(t, { sections: ['group-rating'], url: `${PAGE_URL}&jeSection=media-tags&tab=groups&group=rating` });
  await groups.until(() => groups.root.querySelector('.je-ta-grow[data-group="rating"][data-open="true"]'), 'Groups › Rating opened');
  assert.equal(groups.root.dataset.tab, 'groups');
  assert.ok(groups.tab.classList.contains('active'));
  // The phone menu's label names the tab shown, also when no one clicked it.
  await groups.until(() => groups.document.querySelector('.jea-nav-current').textContent === 'Media Tags', 'the phone menu says Media Tags');

  const legacy = boot(t, { url: `${PAGE_URL}&jeSection=awardsTagsAdminDetails`, sections: ['group-awards'] });
  await legacy.until(() => legacy.root.querySelector('.je-ta-grow[data-group="awards"][data-open="true"]'), 'an older Awards link opens Groups › Awards');

  const display = boot(t, { url: `${PAGE_URL}&tab=display` });
  await display.settle();
  assert.ok(display.document.getElementById('display').classList.contains('active'));
  assert.equal(display.root.querySelector('.je-ta-tabs'), null, 'Media Tags is not drawn for another tab');
});

// Upstream b0a8a963: the page's address keeps the tab shown. For Media Tags it is jeSection=media-tags, with the
// tab's own section in tab=, so a reload or a shared link opens the same section.
test('the address follows the Media Tags tab and its section, and the next tab replaces both', async (t) => {
  const h = boot(t);
  await h.settle();
  const params = () => new URLSearchParams(h.window.location.hash.split('?')[1] || '');
  h.tabButton('media-tags').click();
  await h.until();
  await h.settle();
  assert.equal(params().get('jeSection'), 'media-tags');
  assert.equal(params().get('tab'), h.root.dataset.tab, 'the section shown');
  h.document.querySelector('[data-je-mt-tree] .jea-nav-leaf[data-je-mt-section="rules"]').click();
  await h.settle();
  assert.equal(h.root.dataset.tab, 'rules');
  assert.equal(params().get('tab'), 'rules');
  h.root.querySelector('#jeTaTab-colours').click();
  assert.equal(params().get('tab'), 'colours');
  assert.equal(params().get('name'), 'Jellyfin Enhanced');
  h.tabButton('display').click();
  await h.settle();
  assert.equal(params().get('jeSection'), null);
  assert.equal(params().get('tab'), 'display');
});

// Upstream 5201d47b: showing the Media Tags tab again (the search's end putting the saved tab back)
// keeps the section the address names, so a reload or a copied link still opens that section.
test('showing the Media Tags tab again keeps its section in the address', async (t) => {
  const h = boot(t);
  await h.settle();
  const params = () => new URLSearchParams(h.window.location.hash.split('?')[1] || '');
  h.tabButton('media-tags').click();
  await h.until();
  h.root.querySelector('#jeTaTab-colours').click();
  await h.settle();
  assert.equal(params().get('tab'), 'colours');
  const input = h.document.getElementById('settingsSearchInput');
  input.value = 'rating';
  input.dispatchEvent(new h.window.Event('input', { bubbles: true }));
  await advance(SEARCH_DEBOUNCE + 100);
  input.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await h.settle();
  assert.ok(h.tab.classList.contains('active'));
  assert.equal(h.root.dataset.tab, 'colours');
  assert.equal(params().get('jeSection'), 'media-tags');
  assert.equal(params().get('tab'), 'colours', 'the search ended: the address still names the section shown');
});

test('an address naming a Media Tags section opens it, not the tab the session kept', async (t) => {
  // Restoring the session's tab writes the address too; the link that opened the page still decides.
  const h = boot(t, { sections: ['group-rating'], url: `${PAGE_URL}&jeSection=media-tags&tab=groups&group=rating`, session: { jellyfinEnhancedActiveTab: 'display' } });
  await h.until(() => h.root.querySelector('.je-ta-grow[data-group="rating"][data-open="true"]'), 'Media Tags › Groups › Rating opened');
  await h.settle();
  assert.ok(h.tab.classList.contains('active'));
  assert.equal(h.document.getElementById('display').classList.contains('active'), false);
  assert.equal(h.root.dataset.tab, 'groups');
  const params = new URLSearchParams(h.window.location.hash.split('?')[1] || '');
  assert.equal(params.get('jeSection'), 'media-tags');
  assert.equal(params.get('tab'), 'groups');
});

test('links to the page itself (the sidebar, the tab\'s own links) open in place, without navigating', async (t) => {
  const h = boot(t, { sections: ['overview', 'badges-tmdb'] });
  await h.settle();
  // Following a link fires hashchange and adds a history entry; the page instead opens the target and only rewrites
  // its address to name what is shown (upstream b0a8a963), which does neither.
  const navigations = [];
  h.window.addEventListener('hashchange', () => navigations.push(h.window.location.hash));
  const historyLength = h.window.history.length;
  const notNavigated = (what) => {
    assert.deepEqual(navigations, [], `${what}: the page was not navigated (unsaved changes elsewhere would be lost)`);
    assert.equal(h.window.history.length, historyLength, `${what}: no history entry was added`);
  };
  const address = () => Object.fromEntries(new URLSearchParams(h.window.location.hash.split('?')[1] || ''));
  const link = h.document.querySelector('.jea-nav-leaf[data-je-mt-section="colours"]');
  assert.ok(link, 'the sidebar links to the Colours section');
  h.tabButton('media-tags').click();
  await h.until();
  link.click();
  await h.until(() => h.root.dataset.tab === 'colours', 'the sidebar link opened Colours');
  await h.settle();
  notNavigated('the sidebar link');
  assert.deepEqual(address(), { name: 'Jellyfin Enhanced', jeSection: 'media-tags', tab: 'colours' });
  // The tab's link to a main-page setting (Status badges → TMDB key, in Connections › Services) opens there in place too.
  h.root.querySelector('#jeTaTab-badges').click();
  const tmdb = h.root.querySelector('a[href*="tab=services"]');
  assert.ok(tmdb);
  tmdb.click();
  await h.settle();
  notNavigated('the link to a main-page setting');
  assert.ok(h.document.getElementById('services').classList.contains('active'), 'the Services tab opened');
  assert.deepEqual(address(), { name: 'Jellyfin Enhanced', tab: 'services' });
  // The Enhanced panel's pointer (outside the page, over it): opened in place too.
  const hub = h.document.createElement('a');
  hub.href = 'http://jellyfin.test/web/index.html#/configurationpage?name=Jellyfin%20Enhanced&jeSection=media-tags&tab=server';
  h.document.body.appendChild(hub);
  hub.click();
  await h.until(() => h.root.dataset.tab === 'server', 'the panel pointer opened Server');
  await h.settle();
  notNavigated('the Enhanced panel pointer');
  assert.deepEqual(address(), { name: 'Jellyfin Enhanced', jeSection: 'media-tags', tab: 'server' });
  // A link inside another (older) view of a page is that view's business.
  const other = h.document.createElement('div');
  other.dataset.role = 'page';
  const inOther = h.document.createElement('a');
  inOther.href = '#/configurationpage?name=Jellyfin%20Enhanced&jeSection=media-tags&tab=rules';
  other.appendChild(inOther);
  h.document.body.appendChild(other);
  const otherClick = new h.window.MouseEvent('click', { bubbles: true, cancelable: true });
  inOther.dispatchEvent(otherClick);
  await h.settle();
  assert.equal(otherClick.defaultPrevented, false, 'left to that view');
  assert.equal(h.root.dataset.tab, 'server', 'not opened here');
  // A modified click (new browser tab) is left alone.
  const event = new h.window.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
  link.dispatchEvent(event);
  assert.equal(event.defaultPrevented, false);
});

test('a main-page change is saved by itself and never puts a Media Tags value back', async (t) => {
  const h = boot(t, { wholeForm: true });
  h.page.dispatchEvent(new h.window.Event('pageshow'));
  await h.settle();
  h.tabButton('media-tags').click();
  await h.until();
  h.root.querySelector('#jeTaTab-layout').click();
  const wanted = !h.server.ShowFileSizes;
  h.change(h.root.querySelector('#tagsHideOnHover'), true);
  h.change(h.document.getElementById('showFileSizes'), wanted);
  await h.until(() => h.calls.some((c) => c.kind === 'settings') && h.calls.some((c) => c.kind === 'patch'), 'both saved');
  assert.deepEqual(Object.keys(h.calls.find((c) => c.kind === 'settings').body.Changes), ['ShowFileSizes']);
  assert.equal(h.calls.filter((c) => c.kind === 'put').length, 0, 'the whole configuration is not written');
  assert.equal(h.server.TagsHideOnHover, true);
  assert.equal(h.server.ShowFileSizes, wanted);
});

test('a Media Tags change made while a main-page change is being saved waits for it, and joins the same history', async (t) => {
  let release = null;
  const h = boot(t, { wholeForm: true, settings: (body) => ('ShowFileSizes' in body.Changes && !release ? new Promise((r) => { release = r; }) : undefined) });
  h.page.dispatchEvent(new h.window.Event('pageshow'));
  await h.settle();
  h.tabButton('media-tags').click();
  await h.until();
  h.root.querySelector('#jeTaTab-layout').click();
  h.change(h.document.getElementById('showFileSizes'), !h.server.ShowFileSizes);
  await h.until(() => release, 'the main page is saving');
  h.change(h.root.querySelector('#disableTagsOnSearchPage'), true);
  await advance(600);
  assert.deepEqual(h.calls.filter((c) => c.kind === 'patch'), [], 'no field save while the main page is saving');
  assert.equal(h.root.querySelector('#jeTaSaved').dataset.state, 'saving');
  release();
  await h.until(() => h.calls.some((c) => c.kind === 'patch'), 'the held field save went out');
  await h.until(() => h.root.querySelector('#jeTaSaved').dataset.state === 'saved', 'and was accepted (no conflict)');
  assert.deepEqual(h.calls.find((c) => c.kind === 'patch').body, { Changes: { DisableTagsOnSearchPage: true }, Expected: { DisableTagsOnSearchPage: false } });
  assert.equal(h.server.DisableTagsOnSearchPage, true);
  // Both changes are in the one list; undoing the Media Tags one also shows on its tab.
  const count = () => h.document.querySelector('.je-changes-count').textContent;
  await h.until(() => count() === '2', 'both are listed');
  for (const left of ['1', '0']) {
    h.document.getElementById('jeUndoBtn').click();
    await h.until(() => count() === left, `${left} left after an undo`);
  }
  assert.equal(h.server.DisableTagsOnSearchPage, false, 'the Media Tags change was undone');
  assert.equal(h.server.ShowFileSizes, ({ ...DEFAULTS, ...BASE }).ShowFileSizes, 'and the other one');
  await h.until(() => h.root.querySelector('#disableTagsOnSearchPage')?.checked === false, 'the tab shows it');
});

// What the page can change is known: the settings its controls save (the round trip of the page writes that list), those that take
// more than one changed control, every other setting of the server that has a control on the page (some are off without another
// plugin), and the fields the Media Tags sections declare. A credential never stands in the list.
const EDITED = JSON.parse(readFileSync(new URL('../../../fixtures/config-page-edited-settings.json', import.meta.url), 'utf8'));
const EDITED_IN_LISTS = ['DEFAULT_REGION', 'MaintenanceModeAffectedUsers', 'Shortcuts', 'SonarrUrl', 'SonarrUrlMappings', 'RadarrUrl', 'RadarrUrlMappings'];

test('every setting stands in the list of recent changes with words of the page, not with the name it is stored under', async (t) => {
  const h = boot(t, { wholeForm: true, sections: null });
  h.page.dispatchEvent(new h.window.Event('pageshow'));
  await h.settle();
  h.tabButton('media-tags').click();
  await h.until();
  for (const id of SECTIONS) h.root.querySelector(`#jeTaTab-${id}`).click();
  await h.settle();
  const text = h.page.textContent, card = h.document.querySelector('#jeChangesText b'), count = h.document.querySelector('.je-changes-count');
  const stored = {}, named = {};
  const onPage = Object.keys(DEFAULTS).filter(name => h.document.getElementById(name[0].toLowerCase() + name.slice(1)));
  for (const name of new Set([...EDITED, ...EDITED_IN_LISTS, ...onPage, ...h.JE.adminTags.pageFields()])) {
    const before = count.textContent;
    h.document.dispatchEvent(new h.window.CustomEvent('je-media-tags-store', { detail: { type: 'saved', values: { [name]: 'now' }, previous: { [name]: 'then' } } }));
    if (count.textContent === before) continue;
    named[name] = card.textContent;
    const inWords = name.replace(/_/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2');
    if (named[name] === inWords && !text.includes(inWords)) stored[name] = inWords;
  }
  assert.deepEqual(stored, {}, 'give each of these its words: the label of its control, LISTS in setting-labels.ts, or WORDS.editor of the Media Tags tab');
  assert.deepEqual([named.AutoMovieRequestCustomProfileId, named.QualityTagsPosition, named.TagGroupScopes, named.TagShapeOverrides],
    ['Quality Profile', 'Quality position', 'Where to show', 'Card shapes']);
});

test('a main-page change saves after the Media Tags tab has loaded, over Jellyfin\'s strict getUrl', async (t) => {
  const h = boot(t, { wholeForm: true });
  h.page.dispatchEvent(new h.window.Event('pageshow'));
  await h.settle();
  let reads = 0;
  const read = h.window.ApiClient.getPluginConfiguration;
  // Past a handful of reads the answer never comes, so a read loop cannot spin forever.
  h.window.ApiClient.getPluginConfiguration = async (...args) => (++reads > 5 ? new Promise(() => {}) : read(...args));
  h.tabButton('media-tags').click();
  await h.until();
  await h.settle();
  assert.equal(reads, 1, 'the tab read the configuration once');
  const wanted = !h.server.ShowFileSizes;
  h.change(h.document.getElementById('showFileSizes'), wanted);
  await h.until(() => h.calls.some((c) => c.kind === 'settings'), 'the change was sent');
  assert.deepEqual(h.calls.find((c) => c.kind === 'settings').body.Changes, { ShowFileSizes: wanted });
  await h.settle();
  assert.equal(h.server.ShowFileSizes, wanted, 'the server kept the saved value');
});

// Any part of who is signed in that keeps throwing when read: on the same client, or on a client read anew each time.
for (const [name, unreadable] of [
  ['its server', (h) => { h.window.ApiClient.serverId = () => { throw new Error('server unreadable'); }; }],
  ['its server, from a client read anew each time', (h) => {
    const client = h.window.ApiClient;
    Object.defineProperty(h.window, 'ApiClient', { configurable: true, get: () => Object.assign(Object.create(client), { serverId: () => { throw new Error('server unreadable'); } }) });
  }],
]) {
  test(`an account that cannot be read (${name}): the tab reads nothing and says so, and the page says nothing is saved`, async (t) => {
    const h = boot(t, { wholeForm: true });
    h.expectConsoleError(/the Media Tags tab failed to load/);
    let reads = 0;
    const read = h.window.ApiClient.getPluginConfiguration;
    // Past a handful of reads the answer never comes, so a read loop cannot spin forever.
    h.window.ApiClient.getPluginConfiguration = async (...args) => (++reads > 5 ? new Promise(() => {}) : read(...args));
    h.page.dispatchEvent(new h.window.Event('pageshow'));
    await h.settle();
    reads = 0;
    unreadable(h);
    h.tabButton('media-tags').click();
    await h.until(() => h.root.querySelector('.je-ta-load-error'), 'the tab says its settings could not be loaded');
    await h.settle();
    assert.equal(reads, 0, 'no configuration read for an account that cannot be read');
    assert.equal(h.root.querySelector('.je-ta-tabs'), null, 'no settings drawn');
    h.expectConsoleError(/Could not save a change/);
    h.change(h.document.getElementById('showFileSizes'), !h.server.ShowFileSizes);
    await advance(600);
    await h.until(() => /[Nn]ot saved/.test(h.document.getElementById('jeChangesText').textContent), 'the page says so');
    assert.deepEqual(h.calls.filter((c) => c.kind === 'settings' || c.kind === 'put'), [], 'nothing written');
  });
}

test('Apply all plugin settings and Apply the above save a pending Media Tags change first', async (t) => {
  const h = boot(t, { wholeForm: true });
  h.page.dispatchEvent(new h.window.Event('pageshow'));
  await h.settle();
  h.tabButton('media-tags').click();
  await h.until();
  h.root.querySelector('#jeTaTab-layout').click();
  const posted = (end) => h.calls.findIndex((c) => c.kind === 'post' && c.path.endsWith(end));
  h.change(h.root.querySelector('#tagsHideOnHover'), true);
  h.document.getElementById('resetAllUserSettingsBtn').click();
  await h.until(() => posted('/reset-all-users-settings') >= 0, 'Apply all plugin settings ran');
  const patched = () => h.calls.findIndex((c) => c.kind === 'patch');
  assert.ok(patched() >= 0 && patched() < posted('/reset-all-users-settings'), 'the field save went first');

  h.calls.length = 0;
  h.change(h.root.querySelector('#disableTagsOnSearchPage'), true);
  h.document.dispatchEvent(new h.window.CustomEvent('jea-apply-selected', { detail: { props: ['ShowFileSizes'], labels: ['Show file sizes'] } }));
  await h.until(() => posted('/apply-user-settings') >= 0, 'Apply the above ran');
  assert.ok(patched() >= 0 && patched() < posted('/apply-user-settings'), 'the field save went first');
  assert.equal(h.calls.filter((c) => c.kind === 'put').length, 0);
  assert.deepEqual(h.calls[posted('/apply-user-settings')].body.properties, ['ShowFileSizes']);
});

test('the sidebar marks a Media Tags change that is not saved, until it is saved', async (t) => {
  let refuse = true;
  const h = boot(t, { sections: ['group-quality'],
    patch: (body, server) => {
      if (refuse && 'QualityTagsEnabled' in body.Changes) throw { status: 409, json: async () => ({ conflicts: { QualityTagsEnabled: true } }) };
      return serverPatch(server, body);
    },
  });
  h.tabButton('media-tags').click();
  await h.until();
  h.root.querySelector('#jeTaTab-groups').click();
  h.change(h.root.querySelector('#qualityTagsEnabled'), false);
  const button = h.tabButton('media-tags');
  await h.until(() => button.getAttribute('data-je-mt-state') === 'conflict', 'the sidebar entry is marked');
  assert.match(button.textContent, /changed by someone else, not saved/);
  refuse = false;
  h.root.querySelector('#jeTaSaved [data-je-keep]').click();
  await h.until(() => h.root.querySelector('#jeTaSaved').dataset.state === 'saved', 'Keep mine saved it');
  assert.equal(button.hasAttribute('data-je-mt-state'), false, 'the mark is gone');
  assert.equal(button.querySelector('.je-mt-state-text').textContent, '');
  assert.equal(h.server.QualityTagsEnabled, false);
});

test('searching and clearing the search leaves the Media Tags tab as it was', async (t) => {
  const h = boot(t);
  h.tabButton('media-tags').click();
  await h.until();
  const input = h.document.getElementById('settingsSearchInput');
  input.value = 'rating';
  input.dispatchEvent(new h.window.Event('input', { bubbles: true }));
  await h.until(() => h.form.classList.contains('je-search-mode'), 'the search debounce ran');
  input.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await h.settle();
  assert.equal(h.form.classList.contains('je-search-mode'), false);
  assert.equal(h.tab.style.display, '', 'no display left over from the search');
  assert.equal(h.tab.querySelector(':scope > .je-search-tab-label'), null, 'no leftover tab label');
  assert.ok(h.tab.classList.contains('active'));
});

// Upstream 23281542. The tab is drawn on demand outside the form, so the form's search never saw its settings.
test('the settings search lists matching Media Tags settings under the form, and a hit opens the setting on its tab', async (t) => {
  const h = boot(t, { wholeForm: true, sections: null, config: { StatusTagsOnCollections: true } });
  const { document } = h;
  await h.settle();
  const box = document.getElementById('jeMtSearchResults');
  assert.ok(box, 'the list has its place on the page');
  assert.equal(box.hidden, true, 'hidden until a search finds something');
  assert.equal(box.closest('form'), null, 'outside the form, like the tab');
  assert.equal(box.nextElementSibling, h.tab, 'just above the tab, below the form');
  const input = document.getElementById('settingsSearchInput');
  const count = document.getElementById('settingsSearchCount');
  const hits = () => Array.from(box.querySelectorAll('.je-mt-search-hit'), (b) => [b.querySelector('strong').textContent, b.querySelector('span').textContent]);
  const search = async (value, done = () => !box.hidden) => {
    input.value = value;
    input.dispatchEvent(new h.window.Event('input', { bubbles: true }));
    await advance(SEARCH_DEBOUNCE + 50);
    await eventually(done, 'the search answered');
    await h.settle();
  };

  let reads = 0;
  const readConfiguration = h.window.ApiClient.getPluginConfiguration;
  h.window.ApiClient.getPluginConfiguration = async (...args) => { reads++; return readConfiguration(...args); };
  // A label only the Media Tags tab has: the form finds nothing, the list says where the setting lives.
  await search('badges on collections');
  assert.equal(h.tab.classList.contains('active'), false, 'the tab is not opened for a search');
  assert.equal(h.root.querySelector('[data-field-row]'), null, 'nor drawn: its declarations say what it holds');
  assert.equal(reads, 0, 'and the configuration is not read');
  assert.equal(box.querySelector('.je-search-tab-label').textContent, 'Media Tags');
  assert.deepEqual(hits(), [['Show status badges on collections', 'Status badges › Collections']]);
  assert.equal(count.textContent, '1 in Media Tags', 'not "No results" when only Media Tags matches');
  // A description, a control id, and a section's title (which brings every setting of the section).
  await search('keep status badges off');
  assert.deepEqual(hits(), [['Show status badges on collections', 'Status badges › Collections']]);
  await search('statustagsjustaddeddays');
  assert.deepEqual(hits(), [['Just added', 'Status badges › Time windows']]);
  await search('time windows');
  assert.deepEqual(hits(), [['Just added', 'Status badges › Time windows'], ['New release', 'Status badges › Time windows']]);
  // Never more than 40 rows, and every row is a button with text only.
  await search('tag');
  assert.equal(box.querySelectorAll('.je-mt-search-hit').length, 40);
  assert.equal(box.querySelector('.je-mt-search-hit').type, 'button');
  // Nothing on the tab matches: the list goes away.
  await search('zzzz-no-such-setting', () => box.hidden);
  assert.equal(box.hidden, true);
  assert.deepEqual(hits(), []);
  assert.equal(count.textContent, 'No results');
  assert.equal(reads, 0, 'nor by a later search');

  // A hit in a group: the search is cleared and the tab opens at the group, on the setting.
  await search('letterboxd top 250 list');
  assert.deepEqual(hits().map((hit) => hit[1]), ['Groups › Awards']);
  box.querySelector('.je-mt-search-hit').click();
  await h.until(() => h.root.querySelector('.je-ta-grow[data-group="awards"][data-open="true"]'), 'Groups › Awards opened');
  assert.equal(input.value, '');
  assert.equal(h.form.classList.contains('je-search-mode'), false);
  assert.equal(box.hidden, true);
  assert.ok(h.tab.classList.contains('active'));
  assert.equal(h.root.dataset.tab, 'groups');
  await h.until(() => document.activeElement && document.activeElement.id === 'awardsTagsLetterboxdList', 'the setting has the focus');

  // Leaving the search (Escape) hides the list.
  await search('badges on collections');
  assert.equal(box.hidden, false);
  input.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await h.settle();
  assert.equal(box.hidden, true);
});

test('the stylesheet keeps the hidden Media Tags result list hidden and draws its rows', () => {
  const css = readFileSync(join(config, 'jeAdmin.css'), 'utf8');
  // The list is a flex column, which would show it despite the hidden attribute without the second rule.
  assert.match(css, /\.je-mt-search-results\s*\{[^}]*display:\s*flex/);
  assert.match(css, /\.je-mt-search-results\[hidden\]\s*\{\s*display:\s*none;?\s*\}/);
  assert.match(css, /\.je-mt-search-hit\s*\{/);
});

test('a search answered after a newer one, or after the view is gone, draws nothing', async (t) => {
  const h = boot(t, { lazy: true });
  const { document } = h;
  await h.settle();
  const box = document.getElementById('jeMtSearchResults');
  const input = document.getElementById('settingsSearchInput');
  const type = async (value) => { input.value = value; input.dispatchEvent(new h.window.Event('input', { bubbles: true })); await advance(SEARCH_DEBOUNCE); };
  // The tab's settings are still loading when the second query replaces the first: only the second is drawn.
  await type('time windows');
  assert.equal(box.hidden, true, 'still loading');
  await type('badges on collections');
  await h.until(() => !box.hidden, 'the list drew');
  assert.deepEqual(Array.from(box.querySelectorAll('strong'), (el) => el.textContent), ['Show status badges on collections']);

  const gone = boot(t, { lazy: true });
  await gone.settle();
  const goneBox = gone.document.getElementById('jeMtSearchResults');
  const goneInput = gone.document.getElementById('settingsSearchInput');
  goneInput.value = 'time windows';
  goneInput.dispatchEvent(new gone.window.Event('input', { bubbles: true }));
  await advance(SEARCH_DEBOUNCE);
  gone.page.dispatchEvent(new gone.window.Event('viewdestroy'));
  await advance(400);
  await gone.settle();
  assert.equal(goneBox.hidden, true);
  assert.equal(goneBox.childElementCount, 0);
});

test('the tab asks for all its section scripts at once and runs them in order; one that fails is asked for again', async (t) => {
  let times = 0;
  const h = boot(t, { lazy: true, script: (file, _address, past) => { if (past || !times || !file.endsWith('sections/colours.js')) return undefined; times--; return 'refused'; } });
  const { document } = h;
  await h.settle();
  const append = document.head.appendChild;
  t.after(() => { delete document.head.appendChild; });
  const asked = [], ran = [];
  document.head.appendChild = (node) => {
    const file = /admintags\/(?!admin-tags\.js)([\w./-]+\.js)/.exec(node.src || '')?.[1];
    if (!file) return append(node);
    asked.push(file);
    const { onload } = node;
    node.onload = () => {
      ran.push([file, asked.length]);
      onload();
    };
    return append(node);
  };
  times = 2;
  h.expectConsoleError(/the Media Tags tab failed to load/);
  h.tabButton('media-tags').click();
  await h.until(() => ran.length && !times, 'one script failed twice');
  await h.settle();
  const files = [...h.JE.adminTags.SECTION_FILES];
  assert.deepEqual(asked, [...files, ...files], 'once more, past what the browser may have kept');
  assert.deepEqual(ran, [1, 2].flatMap((round) => files.filter((f) => f !== 'sections/colours.js').map((f) => [f, round * files.length])), 'none waited for the one before it to arrive');
  assert.equal(h.root.querySelector('.je-ta-tabs'), null, 'not drawn without one of its sections');
  asked.length = 0;
  h.tabButton('media-tags').click();
  await h.until();
  assert.deepEqual(asked, files, 'asked for again');
  h.JE.adminTags.current().openTab('colours');
  assert.ok(h.root.querySelector('#tagStyleEditor'));
});

for (const [when, go] of [
  ['the page has come to rest', () => advance(3100)],
  ['somebody goes for its entry', (h) => h.tabButton('media-tags').dispatchEvent(new h.window.Event('pointerover'))],
]) {
  test(`the tab's files are fetched when ${when}, and opening it then asks for none`, async (t) => {
    const h = boot(t, { lazy: true });
    const { document } = h;
    await h.settle();
    const append = document.head.appendChild;
    t.after(() => { delete document.head.appendChild; });
    const asked = [];
    document.head.appendChild = (node) => {
      const file = /admintags\/([\w./-]+\.js)/.exec(node.src || '')?.[1];
      if (file) asked.push(file);
      return append(node);
    };
    assert.deepEqual(asked, []);
    await go(h);
    await h.until(() => h.JE.adminTags?.SECTION_FILES.length < asked.length, 'all files are there');
    await h.settle();
    assert.deepEqual(asked, ['admin-tags.js', ...h.JE.adminTags.SECTION_FILES]);
    assert.equal(h.root.querySelector('.je-ta-tabs'), null, 'nothing is drawn for it');
    h.tabButton('media-tags').click();
    await h.until();
    assert.equal(asked.length, h.JE.adminTags.SECTION_FILES.length + 1);
  });
}

test('a new setting on the Media Tags tab gets its New badge on its row, keeps it when the tab redraws, and loses it on Dismiss', async (t) => {
  const whatsNew = {
    pluginVersion: '12.16.0.0',
    newSettings: { statusTagsOnCollections: '12.16.0.0', showFileSizes: '12.16.0.0' },
    mediaTags: { statusTagsOnCollections: { page: 'JellyfinEnhanced', tab: 'badges', group: null } },
  };
  const h = boot(t, { wholeForm: true, sections: ['badges-families', 'badges-collections', 'badges-windows'], config: { StatusTagsOnCollections: true }, whatsNew });
  const { document } = h;
  h.page.dispatchEvent(new h.window.Event('pageshow'));
  await h.until(() => document.getElementById('je-whats-new-banner'), 'What\'s New answered');
  const frame = () => new Promise((r) => h.window.requestAnimationFrame(() => r()));
  const badges = () => Array.from(h.tab.querySelectorAll('.je-new-badge'), (b) => [b.closest('[data-field-row]')?.dataset.fieldRow ?? null, b.textContent.replace('auto_awesome', '')]);
  assert.deepEqual(badges(), [], 'the tab is not drawn yet');

  // The tab opens after What's New answered: its row is badged as it is drawn.
  h.tabButton('media-tags').click();
  await h.until();
  h.root.querySelector('#jeTaTab-badges').click();
  await frame(); await frame(); await h.settle();
  assert.deepEqual(badges(), [['statusTagsOnCollections', 'New in v12.16.0.0']]);
  const host = h.tab.querySelector('[data-field-row="statusTagsOnCollections"] .je-ta-switch-name');
  assert.equal(host.querySelector(':scope > .je-new-badge').className, 'je-new-badge', 'on the setting\'s name, the same badge the form uses');
  // A redraw that drops the badge puts it back, once.
  host.querySelector('.je-new-badge').remove();
  await frame(); await frame();
  assert.deepEqual(badges(), [['statusTagsOnCollections', 'New in v12.16.0.0']]);
  h.change(document.getElementById('statusTagsJustAddedDays'), '9');
  await h.settle(); await frame(); await frame();
  assert.equal(badges().length, 1, 'never a second badge on the same row');
  assert.ok(document.querySelector('#JellyfinEnhancedForm .je-new-badge'), 'the form\'s own setting is badged as before');

  // Dismiss acknowledges everything: the tab's badges go with the form's, and a later redraw does not bring them back.
  document.querySelector('#je-whats-new-banner .je-whats-new-close').click();
  await h.settle(); await frame(); await frame();
  assert.equal(document.querySelectorAll('.je-new-badge').length, 0);
  h.change(document.getElementById('statusTagsJustAddedDays'), '10');
  await h.settle(); await frame(); await frame();
  assert.equal(document.querySelectorAll('.je-new-badge').length, 0, 'still none after the tab changed');
});

test('the Media Tags badge watcher ends with the view', async (t) => {
  const whatsNew = { pluginVersion: '12.16.0.0', newSettings: { statusTagsOnCollections: '12.16.0.0' }, mediaTags: { statusTagsOnCollections: { page: 'JellyfinEnhanced', tab: 'badges', group: null } } };
  const observers = [];
  const h = boot(t, { wholeForm: true, sections: ['badges-collections'], config: { StatusTagsOnCollections: true }, whatsNew });
  const Real = h.window.MutationObserver;
  h.window.MutationObserver = class extends Real {
    constructor(callback) { super(callback); this.live = false; observers.push(this); }
    observe(target, options) { if (target === h.tab) this.live = true; return super.observe(target, options); }
    disconnect() { this.live = false; return super.disconnect(); }
  };
  h.page.dispatchEvent(new h.window.Event('pageshow'));
  await h.until(() => h.document.getElementById('je-whats-new-banner'), 'What\'s New answered');
  assert.equal(observers.filter((o) => o.live).length, 1, 'one watcher on the tab');
  // Asked again (the page is shown again): still one.
  h.page.dispatchEvent(new h.window.Event('pageshow'));
  await h.settle();
  assert.equal(observers.filter((o) => o.live).length, 1);
  h.page.dispatchEvent(new h.window.Event('viewdestroy'));
  assert.equal(observers.filter((o) => o.live).length, 0, 'released with the view');
});

test('an address naming a Media Tags section, with Media Tags the tab restored from the session, opens it while the tab loads, without an error', async (t) => {
  // The restored tab starts the mount as the page opens; the address then asks for a section while admin-tags.js and
  // its modules are still loading (as in production).
  const h = boot(t, { url: `${PAGE_URL}&jeSection=media-tags&tab=groups&group=rating`, lazy: true, session: { jellyfinEnhancedActiveTab: 'media-tags' } });
  await h.until(() => h.root.querySelector('.je-ta-grow[data-group="rating"][data-open="true"]'), 'Media Tags › Groups › Rating opened');
  await h.settle();
  assert.ok(h.tab.classList.contains('active'));
  assert.equal(h.root.dataset.tab, 'groups');
  assert.deepEqual(h.errors.map(String), [], 'no page error');
});

test('the tab waits for the settings panel\'s Media Tags code (its own component group) before it draws', async (t) => {
  // Its preview and editors are the panel's (component group settings-media-tags), which the page loads at boot
  // with the panel's shell; the tab draws once that group has run, however late it is.
  let release;
  const arrived = new Promise((resolve) => { release = resolve; });
  const asked = [];
  const h = boot(t, { url: `${PAGE_URL}&jeSection=media-tags`, lazy: true, session: { jellyfinEnhancedActiveTab: 'media-tags' },
    loader: { ensure: (ids) => { asked.push([...ids]); return arrived; } } });
  await eventually(() => asked.length, 'the page asked for the panel code');
  assert.deepEqual(asked, [['settings-media-tags']]);
  await h.settle();
  assert.equal(h.JE.adminTags, undefined, 'the tab\'s own scripts are not fetched yet');
  assert.equal(h.root.querySelector('.je-ta-tabs'), null, 'not drawn yet');
  release();
  await h.until();
  assert.deepEqual(h.errors.map(String), [], 'no page error');
});

/** The loader while the settings panel's Media Tags code does not arrive: `ensure` resolves all the same. `h` is set once the page is open. */
function lateCode() {
  const code = { h: null, asked: 0, states: { core: 'ready' }, arrives: false };
  code.loader = { state: () => ({ ...code.states }), ensure: async () => {
    code.asked++;
    if (!code.arrives) return;
    code.states['settings-media-tags'] = 'ready';
    code.h.JE.internals.enhancedUi.createTagPreview = () => null;
  } };
  return code;
}

test('without the settings panel\'s Media Tags code the tab says so, and Retry asks for it again and draws the tab', async (t) => {
  const code = lateCode();
  const h = code.h = boot(t, { lazy: true, loader: code.loader });
  h.expectConsoleError(/the Media Tags tab failed to load/);
  h.tabButton('media-tags').click();
  await h.until(() => h.root.querySelector('[role="alert"]'), 'the tab says that it cannot be shown');
  assert.equal(h.root.querySelector('.je-ta-tabs'), null, 'not drawn without its preview and with buttons that do nothing');
  assert.equal(code.asked, 1);
  const retry = h.root.querySelector('[data-je-mt-retry]');
  assert.equal(retry.textContent, 'Retry');
  code.arrives = true;
  retry.click();
  await h.until();
  assert.equal(code.asked, 2);
  assert.equal(h.root.querySelector('[role="alert"]'), null);
});

test('code the search asked for in vain is asked for again when the tab opens; the search itself does without it', async (t) => {
  const code = lateCode();
  const h = code.h = boot(t, { lazy: true, wholeForm: true, loader: code.loader });
  await h.settle();
  const input = h.document.getElementById('settingsSearchInput');
  input.value = 'poster';
  input.dispatchEvent(new h.window.Event('input', { bubbles: true }));
  await advance(SEARCH_DEBOUNCE + 50);
  await h.until(() => h.document.querySelector('#jeMtSearchResults:not([hidden]) *'), 'the search lists Media Tags settings');
  assert.equal(code.asked, 1);
  code.arrives = true;
  h.tabButton('media-tags').click();
  await h.until();
  assert.equal(code.asked, 2);
  assert.deepEqual(h.errors.map(String), [], 'no page error');
});

test('Media Tags code that will not come any more, the server runs another build: the tab offers Reload, not Retry', async (t) => {
  const code = lateCode();
  const h = code.h = boot(t, { lazy: true, loader: code.loader });
  h.expectConsoleError(/the Media Tags tab failed to load/);
  code.states['settings-media-tags'] = 'ready'; // As the loader calls a group whose files are another build's.
  h.window.__JE_OTHER_BUILD = '99.0';
  h.tabButton('media-tags').click();
  await h.until(() => h.root.querySelector('[role="alert"]'), 'the tab says that it is outdated');
  assert.equal(h.root.querySelector('[data-je-mt-retry]').textContent, 'Reload');
});

// Both come with success, so the browser says of the script that it has loaded.
for (const [what, wrong] of [['its first script', /admin-tags\.js$/], ['its sections', /sections\//], ['one section', /sections\/server\.js$/], ['one of its editors', /tag-styles-editor\.js$/]]) {
  test(`a web page that a proxy sends in place of ${what} is not taken for it: Retry asks again and draws the tab`, async (t) => {
    let away = true;
    const kept = new Set(); // The browser may keep such a page for the address it came from.
    const h = boot(t, { lazy: true, script: (file, address, past) => { if (away && wrong.test(file)) kept.add(address); else if (past) kept.delete(address); return kept.has(address) ? 'page' : undefined; } });
    h.expectConsoleError(/the Media Tags tab failed to load/);
    h.tabButton('media-tags').click();
    await h.until(() => h.root.querySelector('[role="alert"]'), 'the tab says that it cannot be shown');
    away = false;
    const retry = h.root.querySelector('[data-je-mt-retry]');
    assert.equal(retry.textContent, 'Retry');
    retry.click();
    await h.until();
    assert.equal(h.root.querySelector('[role="alert"]'), null);
    assert.ok(h.JE.adminTags.sections.some((s) => s.id === 'server-cache') && h.JE.adminTags.createTagStylesEditor, 'whole');
  });
  // 'refused': many proxies forbid the browser to run such a page as a script; it then says that the script failed.
  for (const page of ['page', 'refused']) test(`such a page (${page}) that the browser has kept in place of ${what} from an earlier visit is not seen by anybody`, async (t) => {
    const fresh = new Set(), run = [];
    const h = boot(t, { lazy: true, script: (file, address, past) => {
      if (past) fresh.add(address); else if (wrong.test(file)) run.push(address);
      return !past && wrong.test(file) && !/[?&]again=/.test(address) && !fresh.has(address) ? page : undefined;
    } });
    h.tabButton('media-tags').click();
    await h.until();
    assert.equal(h.root.querySelector('[role="alert"]'), null);
    assert.ok(h.JE.adminTags.sections.some((s) => s.id === 'server-cache') && h.JE.adminTags.createTagStylesEditor, 'whole');
    const [first, second] = [run[0], run[run.length / 2]];
    assert.ok(fresh.has(first), 'the kept copy is replaced for the next visit');
    assert.notEqual(second, first, 'and this visit asks by an address that no store on the way has an answer for');
  });
  test(`an updated server that answers for ${what} with its stand-in: the tab offers Reload`, async (t) => {
    const h = boot(t, { lazy: true, script: (file) => (wrong.test(file) ? 'other' : undefined) });
    h.expectConsoleError(/the Media Tags tab failed to load/);
    h.tabButton('media-tags').click();
    await h.until(() => h.root.querySelector('[role="alert"]'), 'the tab says that it is outdated');
    assert.match(h.root.querySelector('[role="alert"]').textContent, /was updated since this browser tab was opened/);
    assert.equal(h.root.querySelector('[data-je-mt-retry]').textContent, 'Reload');
  });
}

test('the stylesheet that did not arrive with the first script is asked for again with it', async (t) => {
  let away = true;
  const h = boot(t, { lazy: true, script: (file) => (away && /admin-tags\.(js|css)$/.test(file) ? 'page' : undefined) });
  h.expectConsoleError(/the Media Tags tab failed to load/);
  h.tabButton('media-tags').click();
  await h.until(() => h.root.querySelector('[role="alert"]'), 'the tab says that it cannot be shown');
  assert.equal(h.document.getElementById('jeTagAdminCss'), null);
  away = false;
  h.root.querySelector('[data-je-mt-retry]').click();
  await h.until();
  assert.equal(h.document.querySelectorAll('#jeTagAdminCss').length, 1);
});

test('the search says that it did not look through the Media Tags settings when their files did not arrive, and leads to the tab', async (t) => {
  let away = true;
  const h = boot(t, { lazy: true, wholeForm: true, script: (file) => (away && /admin-tags\.js$/.test(file) ? 'page' : undefined) });
  h.expectConsoleError(/could not load the Media Tags settings for the search/);
  await h.settle();
  const input = h.document.getElementById('settingsSearchInput'), count = h.document.getElementById('settingsSearchCount');
  const said = [];
  const heard = new h.window.MutationObserver(() => said.push(count.textContent));
  heard.observe(count, { childList: true });
  input.value = 'badges on collections';
  input.dispatchEvent(new h.window.Event('input', { bubbles: true }));
  await advance(SEARCH_DEBOUNCE + 50);
  await h.until(() => h.document.querySelector('#jeMtSearchResults:not([hidden]) button'), 'the search says something of Media Tags');
  await h.settle();
  heard.disconnect();
  assert.deepEqual(said, ['Searching…', 'Not all searched'], 'and never that there is nothing while the files are on their way');
  const lines = h.document.querySelectorAll('#jeMtSearchResults button');
  assert.equal(lines.length, 1);
  assert.equal(lines[0].querySelector('strong').textContent, 'The Media Tags settings were not searched');
  input.value = 'badges on seasons';
  input.dispatchEvent(new h.window.Event('input', { bubbles: true }));
  await h.until(() => count.textContent === 'Searching…', 'the next search began');
  assert.equal(h.document.getElementById('jeMtSearchResults').hidden, true, 'without the line of the one before');
  await h.until(() => !h.document.getElementById('jeMtSearchResults').hidden, 'the next search says so too');
  away = false;
  h.document.querySelector('#jeMtSearchResults button').click();
  await h.until();
  assert.equal(input.value, '');
  assert.equal(h.document.getElementById('jeMtSearchResults').hidden, true);
  assert.ok(h.tab.classList.contains('active'));
});

test('the search finds Media Tags settings in an old page too, when their files came from the updated server', async (t) => {
  const code = lateCode();
  const h = code.h = boot(t, { lazy: true, wholeForm: true, loader: code.loader });
  code.states['settings-media-tags'] = 'ready'; // Answered with the stand-in: the page of before the update asked for it.
  h.window.__JE_OTHER_BUILD = '99.0';
  await h.settle();
  const input = h.document.getElementById('settingsSearchInput');
  input.value = 'poster';
  input.dispatchEvent(new h.window.Event('input', { bubbles: true }));
  await advance(SEARCH_DEBOUNCE + 50);
  await h.until(() => h.document.querySelector('#jeMtSearchResults:not([hidden]) *'), 'the search lists Media Tags settings');
  assert.deepEqual(h.errors.map(String), [], 'no page error');
});

test('the Media Tags tab keeps no transform once shown: its Undo bar stays fixed to the window', () => {
  // slideUpFade ends on transform: translateY(0) and keeps it (forwards); any transform makes the tab the containing
  // block of the tab's position: fixed Undo bar, which then sits at the bottom of the tab, often below the window.
  const css = readFileSync(join(config, 'jeAdmin.css'), 'utf8');
  const rule = /#JellyfinEnhancedPage \.jea-main \.jellyfin-tab-content\.je-mt-tab\.active \{([^}]*)\}/.exec(css);
  assert.ok(rule, 'the tab has its own rule');
  const name = /animation(?:-name)?:\s*([\w-]+)/.exec(rule[1]);
  assert.ok(name && name[1] !== 'slideUpFade', 'the tab does not run slideUpFade');
  const frames = new RegExp(`@keyframes ${name[1]} \\{([^}]*\\}[^}]*)\\}`).exec(css);
  assert.ok(frames, `@keyframes ${name[1]} exists`);
  assert.doesNotMatch(frames[1], /transform/, 'its keyframes leave no transform');
});

test('at a 1400px window (896px for the tab beside the drawer and the sidebar) the live preview stays beside the settings', () => {
  // The tab folds its preview into a toggle above the settings below a container width; that width must be under what
  // the tab gets in a 1400px window, as the separate page had (the preview beside the settings).
  const css = readFileSync(resolve(jsRoot, 'enhanced/admintags/admin-tags.css'), 'utf8');
  const narrow = [...css.matchAll(/@container je-ta \(max-width: (\d+)px\) \{([\s\S]*?)\n\}/g)]
    .filter((m) => /\.je-ta-preview-toggle \{ display: flex/.test(m[2]));
  assert.equal(narrow.length, 1, 'one container rule folds the preview');
  assert.ok(Number(narrow[0][1]) < 896, `folds below ${narrow[0][1]}px`);
});

test('the tab is a section of the page: the sidebar navigates it on a desktop, the page\'s chip row on a phone, no title row of its own', async (t) => {
  const h = boot(t, { sections: null });
  await h.settle();
  h.tabButton('media-tags').click();
  await h.until();
  // No second title or ADMIN chip: the page's header and sidebar say where this is.
  assert.equal(h.root.querySelector('.je-ta-head, .je-ta-title, .je-ta-admin-chip'), null);
  // Each section is named by its own visible heading (the section tabs are hidden on a desktop).
  for (const id of SECTIONS) {
    const panel = h.root.querySelector(`#jeTaPanel-${id}`);
    const title = h.root.querySelector(`#${panel.getAttribute('aria-labelledby')}`);
    assert.equal(title?.tagName, 'H2', `${id} is named by its heading`);
    assert.equal(title.closest('.je-ta-panel'), panel);
  }
  // The save status sits beside the open section's heading; a change that is not saved floats over the page.
  const saved = h.root.querySelector('#jeTaSaved');
  assert.equal(saved.closest('.je-ta-panel-head'), h.root.querySelector(`#jeTaPanel-${h.root.dataset.tab} > .je-ta-panel-head`), 'beside the open section\'s heading');
  const css = readFileSync(resolve(jsRoot, 'enhanced/admintags/admin-tags.css'), 'utf8');
  assert.match(css, /@media \(min-width: 901px\) \{ \.je-ta-tabs \{ display: none; \} \}/, 'the section row is hidden where the page shows its sidebar (jeAdmin.css: drawer below 901px)');
  assert.match(css, /\.je-ta-saved:is\(\[data-state="error"\], \[data-state="conflict"\]\) \{\n    position: fixed; left: 50%; bottom: 30px;/, 'a change that is not saved floats where the page\'s Save dock does');
  assert.doesNotMatch(css, /\.je-ta-tabs \{[^}]*position: sticky/, 'the phone chip row stays in the flow (the page\'s menu bar is the sticky one)');
  // A section that opens with its cards starts at the first card: keyboard focus lands on that card's title, which shows it.
  const leaf = (id) => h.document.querySelector(`[data-je-mt-tree] .jea-nav-leaf[data-je-mt-section="${id}"]`);
  leaf('layout').click();
  await h.settle();
  assert.equal(h.document.activeElement, h.root.querySelector('#jeTaPanel-layout .je-ta-card-title'), 'Layout defaults: its first card');
  assert.equal(h.root.querySelector('#jeTaPanel-layout').dataset.lead, 'card');
  leaf('groups').click();
  await h.settle();
  assert.equal(h.document.activeElement, h.root.querySelector('#jeTaPanel-groups .je-ta-card-title'), 'Groups: the card holding its rows');
  // A group row is the page's setting row: name first, then the sample, the switch and Edit (the same order for the keyboard).
  const head = h.root.querySelector('.je-ta-grow[data-group="quality"] > .je-ta-grow-head');
  assert.deepEqual(Array.from(head.children, (c) => c.className), ['je-ta-grow-text', 'je-ta-grow-sample', 'material-icons je-ta-peruser', 'je-ta-grow-check', 'je-ta-expand']);
  // Its switch is named by the row's visible name and scope, and described by the summary.
  const sw = head.querySelector('.je-ta-grow-check input');
  assert.equal(h.root.querySelector(`#${sw.getAttribute('aria-labelledby')}`), head.querySelector('.je-ta-grow-name'));
  assert.equal(h.root.querySelector(`#${sw.getAttribute('aria-describedby')}`), head.querySelector('.je-ta-grow-sum'));
  // A card whose settings reach different people marks the per-user ones only, with the page's icon: Hide tags on hover is per user, the search page is shared.
  assert.deepEqual(['tagsHideOnHover', 'disableTagsOnSearchPage'].map((id) => Boolean(h.root.querySelector(`[data-field-row="${id}"] .je-ta-peruser`))), [true, false]);
  const mark = h.root.querySelector('[data-field-row="tagsHideOnHover"] .je-ta-peruser');
  assert.equal(mark.previousElementSibling, h.root.querySelector('#tagsHideOnHover'), 'beside the switch, as on the page\'s other tabs');
  assert.deepEqual([mark.textContent, mark.getAttribute('role'), mark.getAttribute('aria-label'), mark.title], ['group', 'img', 'Per-user setting', 'Each user has a personal copy. Existing users keep theirs until you overwrite it.']);
  assert.equal(h.root.querySelector('.je-ta-scope'), null, 'the older New users / Everyone badges are gone');
  // Collapsed groups summarise their current choice, not their whole description (which stays inside the group).
  for (const g of ['awards', 'logos', 'custom']) assert.match(h.root.querySelector(`#jeTaSum-group-${g}`).textContent, /\S/, `${g} has a summary line`);
  // An explanation with nothing to set (Rules' locked items) is a closed disclosure, not a card.
  const note = h.root.querySelector('[data-section="rules-locks"]');
  assert.equal(note.tagName, 'DETAILS');
  assert.equal(note.open, false);
  // The switches other settings depend on take the page's master-switch look.
  assert.deepEqual(Array.from(h.root.querySelectorAll('.je-ta-switch--master'), (l) => l.dataset.fieldRow).sort(), ['nativePosterTagsEnabled', 'tagCacheServerMode', 'tagStylesEnabled']);
  // Quality's display and audio-language options sit under two closed disclosures after its category list.
  const more = Array.from(h.root.querySelectorAll('#jeTaGroup-quality details.je-ta-more'));
  assert.deepEqual(more.map((d) => [d.dataset.more, d.open]), [['Display behaviour', false], ['Audio language defaults', false]]);
  assert.ok(more[0].querySelector('#qualityHdrDisplayMode') && more[1].querySelector('#qualityTagsPreferredAudioLanguage'));
});

test('a tab that cannot be drawn says so, and its message and button name the same action (Retry)', async (t) => {
  const h = boot(t);
  h.expectConsoleError(/the Media Tags tab failed to load/);
  const real = h.JE.adminTags.mountTab;
  let fail = true;
  h.JE.adminTags.mountTab = (...args) => (fail ? Promise.reject(new Error('not ready')) : real(...args));
  await h.settle();
  h.tabButton('media-tags').click();
  await h.until(() => h.root.querySelector('[role="alert"]'), 'the not-ready message shows');
  const alert = h.root.querySelector('[role="alert"]');
  const button = alert.querySelector('[data-je-mt-retry]');
  assert.equal(button.textContent, 'Retry');
  assert.match(alert.textContent, /cannot be shown\. Retry, and if this stays/);
  assert.doesNotMatch(alert.textContent, /Reload the page|Try again/);
  fail = false;
  button.click();
  await h.until();
  assert.equal(h.root.querySelector('[role="alert"]'), null, 'Retry draws the tab');
});

test('ATB-R2-001: through the real save store, a confirmation resumed after an account change writes nothing', async (t) => {
  const h = boot(t);
  const token = { value: 'token-a' };
  h.window.ApiClient.accessToken = () => token.value;
  h.tabButton('media-tags').click();
  await h.until();
  const answers = [];
  h.window.JEAdmin.confirm = () => new Promise((resolve) => answers.push(resolve));
  h.document.getElementById('resetAllUserSettingsBtn').click();
  await h.until(() => answers.length === 1, 'the confirmation opened');
  const before = h.calls.length;
  token.value = 'token-b';
  answers[0](true);
  await h.settle();
  assert.deepEqual(h.calls.slice(before), [], 'no read-modify-write and no reset as the next account');
  assert.equal(h.document.querySelector('.jea-dialog'), null, 'no notice for the old account');
});

// Upstream 84954dc5: Jellyfin's Dashboard.confirm adds a history entry and goes back when it closes, and the router
// then builds the configuration page a second time, a copy without the sidebar whose Media Tags tab never loads.
test('the tab\'s confirmations use the page\'s own dialog, not Jellyfin\'s, which builds the page again when it closes', async (t) => {
  const h = boot(t);
  const asked = [];
  let answer = false;
  h.window.JEAdmin.confirm = async (text, title) => { asked.push(title); return answer; };
  h.window.Dashboard.confirm = () => assert.fail('Jellyfin\'s dialog adds a history entry and goes back when it closes');
  await h.settle();
  h.tabButton('media-tags').click();
  await h.until(() => h.root.querySelector('#jeTaApplyAll'), 'the Overview drew');
  const resets = () => h.calls.filter((c) => c.kind === 'post' && c.path.endsWith('/reset-all-users-settings')).length;
  // Cancel: nothing is applied.
  h.root.querySelector('#jeTaApplyAll').click();
  await h.settle();
  assert.deepEqual(asked, ['Apply defaults to all users']);
  assert.equal(resets(), 0);
  // Confirmed: the defaults go to every user.
  answer = true;
  h.root.querySelector('#jeTaApplyAll').click();
  await h.until(() => resets() === 1, 'the defaults were applied');
  // The other confirmations in the tab ask the same way.
  answer = false;
  h.root.querySelector('[data-ov="rebuild"]').click();
  await h.settle();
  assert.deepEqual(asked, ['Apply defaults to all users', 'Apply defaults to all users', 'Rebuild the server tag cache?']);
});

test('clicking the open Media Tags entry in the sidebar goes back to its Overview; from another tab it keeps the section shown last, marked in the sidebar', async (t) => {
  const h = boot(t, { url: `${PAGE_URL}&jeSection=media-tags&tab=server` });
  await h.until(() => h.root.dataset.tab === 'server', 'an address naming Server opens it');
  const marked = () => Array.from(h.document.querySelectorAll('[data-je-mt-tree] .jea-nav-leaf.on'), (a) => a.dataset.jeMtSection);
  h.tabButton('display').click();
  await h.settle();
  h.tabButton('media-tags').click();
  await h.settle();
  assert.equal(h.root.dataset.tab, 'server');
  assert.deepEqual(marked(), ['server']);
  h.tabButton('media-tags').querySelector('h3').click();
  await h.until(() => h.root.dataset.tab === 'overview', 'the open entry opened Overview');
  assert.deepEqual(marked(), ['overview']);
  assert.equal(new URLSearchParams(h.window.location.hash.split('?')[1]).get('tab'), 'overview', 'and the address names it');
});

test('the settings the usage report sends carry its icon on the Media Tags tab too when it is drawn', async (t) => {
  const h = boot(t, { sections: null });
  await h.settle();
  const names = ['QualityTagsEnabled', 'RatingTagsEnabled', 'RatingTagsShowCritic', 'NativePosterTagsEnabled', 'TagLabelDensity', 'QualityTagsPosition', 'RatingTagsOnMovies'];
  h.window.JEAdmin.markAnalytics(names);
  h.tabButton('media-tags').click();
  await h.until();
  const icons = (el) => el.querySelectorAll('.jea-analytics').length;
  const row = (id) => h.root.querySelector(`[data-field-row="${id}"]`);
  assert.ok(h.root.querySelector('.je-ta-grow[data-group="quality"] .je-ta-grow-check').previousElementSibling.matches('.jea-analytics'), 'a group\'s own switch: just before it');
  assert.equal(icons(h.root.querySelector('.je-ta-grow[data-group="genre"] .je-ta-grow-head')), 0, 'not a group that is not reported');
  assert.equal(icons(row('nativePosterTagsEnabled')), 1);
  assert.ok(h.root.querySelector('#nativePosterTagsEnabled').nextElementSibling.matches('.jea-analytics'), 'beside the switch, not the label');
  assert.equal(icons(row('tagLabelDensity')), 1);
  assert.equal(icons(row('nativePosterTagsWebClientNames')), 0);
  assert.equal(icons(h.root.querySelector('.je-ta-grow[data-group="rating"] .je-ta-grow-head')), 1, 'one per row, also when the group has settings without a label');
  assert.equal(icons(h.root.querySelector('[data-section="layout-groups"] .je-ta-card-title')), 1, 'the positions have no label of their own: their card is marked');
  assert.equal(icons(h.root.querySelector('#ratingTagsOnMovies').closest('label')), 1);
  h.window.JEAdmin.markAnalytics();
  assert.equal(icons(row('nativePosterTagsEnabled')), 1, 'marked once');
});

test('with no docked menu to read (a phone), what must be solid follows the theme\'s page colour', async (t) => {
  const h = boot(t, { wholeForm: true });
  await h.settle();
  h.document.documentElement.style.backgroundColor = 'rgb(0, 0, 0)';
  const ground = h.document.createElement('div');
  ground.className = 'backgroundContainer';
  ground.style.backgroundColor = 'rgba(0, 164, 220, 0.2)';
  h.document.body.prepend(ground);
  const page = h.document.getElementById('JellyfinEnhancedPage');
  t.after(() => { ground.remove(); h.document.documentElement.style.backgroundColor = ''; });
  page.dispatchEvent(new h.window.Event('pageshow'));
  await h.until(() => page.style.getPropertyValue('--jea-page'), 'the theme was read');
  assert.equal(page.style.getPropertyValue('--jea-page'), 'rgb(0, 33, 44)');
  assert.equal(page.style.getPropertyValue('--jea-panel'), 'rgb(13, 44, 55)');
});

test('an address that opens Media Tags switches to it as a click does: nothing of the form above it, and the address follows the section shown', async (t) => {
  const h = boot(t, { url: `${PAGE_URL}&jeSection=media-tags&tab=server` });
  await h.until(() => h.root.dataset.tab === 'server', 'the address opened Server');
  assert.ok(h.page.classList.contains('je-mt-active'), 'the form\'s own hint and footer space are hidden by this class');
  h.root.querySelector('#jeTaTab-colours').click();
  assert.equal(new URLSearchParams(h.window.location.hash.split('?')[1]).get('tab'), 'colours');
});
