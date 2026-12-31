import { readFileSync } from 'node:fs';
import { createHarness, jsonResponse } from './harness.mjs';
import { until as reached } from './runtime/clock.mjs';
import { resolveGroups } from './eval-reads.mjs';
import { bootstrapFixture, USER_A, USER_B, USER_C } from '../contracts/fixtures.mjs';

/** What the server sends, with success, for a script of a build it no longer runs. */
const otherBuildScript = () => readFileSync(new URL('../../../Jellyfin.Plugin.JellyfinEnhanced/Features/Platform/Services/OtherBuildScript.cs', import.meta.url), 'utf8').split('"""')[1];

/**
 * Boots the real loader (js/plugin.js) against a component manifest and groups file the test chooses, with the
 * script transport simulated (no network). Real modules named in `real` execute unchanged; any other module
 * runs the test's own function from `modules` (or nothing), so a test controls exactly what each group does.
 *
 * Everything observable goes into one ordered `log`: `<module path>` when a module runs, `init:<path>` when an
 * initializer made by `defines()` is called, `tab:<id>` when JE.nativeTabs.register is called (once the real
 * enhanced/native-tabs.js has run), and whatever the test pushes itself.
 *
 * Users are named 'user-a', 'user-b' and 'user-c' by the tests; the host and the bootstrap contract only accept
 * GUID identities, so the harness signs them in under the fixture GUIDs (`ids`, and `nameOf` to read one back).
 */

/** Modules plugin.js needs to boot at all: navigation (triggers), session (user switch), config (loadSettings). */
export const BOOT_MODULES = ['core/navigation.js', 'core/session.js', 'enhanced/config.js'];
/** Adds what the Home tab rules use: the lifecycle registry, the body observer, helpers and the native-tab registry. */
export const TAB_MODULES = ['core/navigation.js', 'core/session.js', 'core/lifecycle.js', 'core/dom-observer.js', 'core/ui-kit.js',
  'enhanced/config.js', 'enhanced/helpers.js', 'enhanced/native-tabs.js'];

const USER_IDS = { 'user-a': USER_A, 'user-b': USER_B, 'user-c': USER_C };
const USER_NAMES = Object.fromEntries(Object.entries(USER_IDS).map(([name, id]) => [id, name]));
/** The test's name for a signed-in GUID. */
export const nameOf = id => USER_NAMES[String(id).replace(/-/g, '').toLowerCase()] ?? id;

/** Waits for a condition: resolves as soon as it holds, fails once nothing is left that could bring it about. */
export const until = (predicate, message = 'the loader did not reach the expected state') => reached(predicate, message, { within: 3000 });

/**
 * A module body that defines the given JE functions (dotted paths create their namespace the way the real
 * modules do, `JE.x = JE.x || {}`). Each records `init:<path>` and its arguments when called.
 * @param {...string} paths
 * @returns {(JE: object, boot: object) => void}
 */
export function defines(...paths) {
  return (JE, boot) => {
    for (const path of paths) {
      const parts = path.split('.');
      let owner = JE;
      for (const part of parts.slice(0, -1)) owner = owner[part] = owner[part] || {};
      owner[parts[parts.length - 1]] = function (...args) {
        boot.log.push(`init:${path}`);
        boot.calls.push({ path, args });
        return `result:${path}`;
      };
    }
  };
}

/**
 * @param {import('node:test').TestContext} t
 * @param {object} options
 * @param {string[]} options.manifest - The component manifest (ComponentScripts).
 * @param {Array<object>|undefined} [options.groups] - The raw groups array (as in js/component-groups.json); undefined leaves it out of the payload.
 * @param {object} [options.publicConfig] - PublicConfig of every payload.
 * @param {object|null} [options.privateConfig] - PrivateConfig of every payload (the server sends it to administrators only).
 * @param {object|null|((user: string) => object|null)} [options.userSettings] - The settings document the server resolved (PascalCase), or one
 *   per user name; null: the document could not be loaded.
 * @param {boolean} [options.hasPluginPages] - The payload says the Plugin Pages plugin is installed.
 * @param {boolean} [options.hasCustomTabs] - The payload says the Custom Tabs plugin is installed.
 * @param {object|((user: string) => object)} [options.bookmarks] - The saved bookmark document's Bookmarks map, or one per user name.
 * @param {(user: string) => object|Promise<object>} [options.data] - The whole bootstrap payload per user name (overrides the two above).
 * @param {(path: string, request: object) => any} [options.ajax] - Answers every ApiClient.ajax call (overrides `data`).
 * @param {string[]} [options.real] - Modules that execute for real.
 * @param {Object<string, Function>} [options.modules] - Test bodies for the other modules: (JE, boot) => void.
 * @param {(ids: string[]|null, index: number, past?: boolean) => ({ fail?: boolean, define?: string[], hold?: Promise<any>, whole?: string[], other?: boolean }|undefined)} [options.bundle]
 *   How a bundle request is answered. `ids` is the `g=` list, null for the whole-manifest route. `define: []` is a web page of a proxy; `past`: only fetched, past the browser's cache. `whole`: the modules of a
 *   whole bundle, sent whatever was asked for. `other`: the server runs another build by now and sends its stand-in.
 * @param {(name: string, past?: boolean) => ('ok'|'error'|'other'|'page'|number)} [options.file] - How a per-file request is answered; a number is an HTTP status, 'other' as above, 'page' a proxy's web page with success; `past`: asked for past the browser's cache. The loader fetches
 *   the files of a group before it runs them: `boot.fetched` has these requests, and a file that failed there is in `boot.files` as well.
 * @param {(name: string, past: boolean) => ('page'|undefined)} [options.first] - How the two scripts before the bundle are answered ('enhanced/translations.js', 'contracts/bootstrap.js'): a proxy's
 *   web page, or themselves; `past`: only fetched, past the browser's cache.
 * @param {() => (boolean|'page'|Promise<boolean>)} [options.reachable] - Whether the server itself answers (its uncached address; 'page': a proxy's web page does, with success), whatever the files say: those may come from the browser's cache.
 * @param {boolean} [options.dev] - The script tag says dev mode.
 * @param {string} [options.tag] - Further attributes of the script tag, as the server writes them.
 * @param {boolean} [options.admin] - The signed-in users are administrators (the host's word; the payload must agree).
 * @param {object} [options.apiClient] - Further members of the host's client.
 * @param {string} [options.url] - The page address.
 * @param {object} [options.translations] - What the translations module loads. With none at all the loader takes the server for away.
 * @param {(name: string, JE: object, boot: object) => void} [options.afterModule] - Called after every module.
 * @param {object} [options.stored] - The page is opened with this sign-in saved in the browser (fields of a jellyfin_credentials
 *   server over user-a's own), and the host has not signed in yet: `signIn()` does.
 * @param {(path: string, request: object) => any} [options.early] - Answers what the loader itself fetches for the saved sign-in
 *   (default: that user's payload and user record). Every such request is in `boot.early`.
 * @param {Object<string, string>} [options.storage] - localStorage entries set before the loader runs.
 * @param {Function} [options.MessageChannel] - jsdom has none; with one, and a <main> in the page, the loader waits for the first view.
 */
export function bootLoader(t, {
  manifest, groups, publicConfig = {}, privateConfig = null, userSettings = {}, hasPluginPages = false, hasCustomTabs = false, bookmarks, data, ajax, real = BOOT_MODULES, modules = {}, bundle, file, first, reachable = () => true, dev = false, admin = false,
  url = 'http://jellyfin.test/web/index.html#!/home', html = '', translations = { language: 'English' }, afterModule, expectedConsoleErrors = [],
  stored, early, storage = {}, scriptTiming, tag = '', MessageChannel, apiClient = {}, beforeLoader
} = {}) {
  let user = stored ? null : 'user-a', token = 'test-token', serverId = 'server-a';
  const earlyRequests = [], hostRequests = [];
  const log = [], calls = [], requests = [], files = [], fetched = [], scripts = [], arrivals = [], registrations = [];
  const realSet = new Set(real);
  const settingsFor = name => (typeof userSettings === 'function' ? userSettings(name) : userSettings);
  const bookmarksFor = name => {
    const saved = typeof bookmarks === 'function' ? bookmarks(name) : bookmarks;
    return saved && { BookmarkSnapshot: { Document: JSON.stringify({ Bookmarks: saved }), Revision: 'bookmarks-r1' } };
  };
  // The payload is the server's: the groups as Features/Platform resolves them (id, after, modules; no notes).
  const payloadFor = name => bootstrapFixture({ UserId: USER_IDS[name], Version: '1.2.3', PublicConfig: { ...publicConfig }, HasPluginPages: hasPluginPages, HasCustomTabs: hasCustomTabs, ...(privateConfig ? { PrivateConfig: privateConfig } : {}),
    UserSettings: { Settings: settingsFor(name) === null ? null : { IsAdmin: admin, ...settingsFor(name) }, ...bookmarksFor(name) }, ComponentScripts: manifest,
    ...(groups === undefined ? {} : { ComponentGroups: groups.map(group => ({ id: group.id, after: group.after || [], modules: group.modules })) }) });
  const answerFile = (name, past) => {
    fetched.push(name);
    const answer = file?.(name, past) || 'ok';
    if (answer === 'ok') return new Response('');
    if (answer === 'other') return new Response(otherBuildScript());
    if (answer === 'page') return new Response('\n<!DOCTYPE html><title>Back soon</title>');
    files.push({ name, async: false });
    if (answer === 'error') throw new TypeError('Failed to fetch');
    return new Response('', { status: answer });
  };
  const h = createHarness({ url, expectedConsoleErrors,
    html: `<script plugin="Jellyfin Enhanced" version="1.2.3-build123"${dev ? ' dev="true"' : ''}${tag && ` ${tag}`}${stored ? ' src="http://jellyfin.test/JellyfinEnhanced/script?v=1.2.3-build123"' : ''}></script>${html}`,
    fetch: async (address, request) => {
      const path = new URL(address).pathname, name = path.split('/js/')[1];
      if (manifest.includes(name)) return answerFile(name, request?.cache === 'reload');
      if (['enhanced/translations.js', 'contracts/bootstrap.js', 'others/splashscreen.js'].includes(name)) { first?.(name, true); return new Response(''); }
      if (path.endsWith('/bundle.js')) { if (bundle?.(new URL(address).searchParams.get('g')?.split(',') ?? null, requests.length, request?.cache === 'reload')?.fail) throw new TypeError('Failed to fetch'); return new Response(''); }
      if (path === '/JellyfinEnhanced/cache-key') { const answer = await reachable(); if (answer === 'page') return new Response('<!DOCTYPE html><title>Back soon</title>'); if (answer) return new Response('key'); throw new TypeError('Failed to fetch'); }
      if (!stored) throw new Error(`Unexpected network request: ${address}`);
      earlyRequests.push({ url: address, path, authorization: request?.headers?.Authorization });
      const answer = await (early ? early(path, request) : path.endsWith('/bootstrap') ? payloadFor(stored.user ?? 'user-a')
        : { Id: USER_IDS[stored.user ?? 'user-a'], Policy: { IsAdministrator: admin } });
      return answer instanceof Response ? answer : jsonResponse(answer);
    },
    apiClient: { ...apiClient, serverId: () => serverId, accessToken: () => token, getCurrentUserId: () => USER_IDS[user] ?? null, getCurrentUser: async () => { hostRequests.push('user'); return { Id: USER_IDS[user], Policy: { IsAdministrator: admin } }; }, ajax: async request => {
      const path = new URL(request.url).pathname;
      hostRequests.push(path);
      if (ajax) return ajax(path, request);
      if (path.endsWith('/bootstrap')) return data ? data(user) : payloadFor(user);
      if (path.endsWith('/live')) return payloadFor(user).Live.Stamp;
      throw new Error(`Unexpected endpoint ${path}`);
    } } });
  t.after(() => h.close());
  h.window.requestIdleCallback = callback => { queueMicrotask(() => callback({ didTimeout: false, timeRemaining: () => 100 })); return 1; };
  for (const [key, value] of Object.entries(storage)) h.window.localStorage.setItem(key, value);
  if (MessageChannel) h.window.MessageChannel = MessageChannel;
  // What the browser says about its load of plugin.js (jsdom: nothing).
  if (scriptTiming) h.window.performance.getEntriesByName = name => (name.includes('/JellyfinEnhanced/script') ? [scriptTiming] : []);
  const saveSignIn = ({ user: name = 'user-a', ...fields }) => h.window.localStorage.setItem('jellyfin_credentials', JSON.stringify({
    Servers: [{ Id: 'server-a', ManualAddress: 'http://jellyfin.test', UserId: USER_IDS[name], AccessToken: 'stored-token', DateLastAccessed: 1, ...fields }] }));
  if (stored) saveSignIn(stored);
  const JE = () => h.window.JellyfinEnhanced;
  const boot = { log, calls };
  let resolved = null;
  const groupScripts = id => {
    resolved = resolved || new Map(resolveGroups(manifest, groups).map(group => [group.id, group.scripts]));
    return resolved.get(id);
  };
  const execute = name => {
    log.push(name);
    if (realSet.has(name)) h.load(name);
    modules[name]?.(JE(), boot);
    if (name === 'enhanced/native-tabs.js' && JE().nativeTabs && typeof JE().nativeTabs.register === 'function') {
      const register = JE().nativeTabs.register;
      JE().nativeTabs.register = (...args) => { log.push(`tab:${args[0]}`); registrations.push(args); return register(...args); };
    }
    afterModule?.(name, JE(), boot);
  };
  const append = h.document.head.appendChild.bind(h.document.head);
  h.document.head.appendChild = node => {
    const result = append(node);
    if (node.tagName !== 'SCRIPT') return result;
    scripts.push(node);
    const address = new URL(node.src);
    const path = address.pathname;
    const instead = first?.(path.split('/js/')[1], false);
    // The browser does not run a page that says "nosniff": to it the script has failed.
    if (instead) queueMicrotask(() => (instead === 'page' ? node.onload?.() : node.onerror?.(new h.window.Event('error'))));
    else if (path.endsWith('/translations.js')) {
      queueMicrotask(() => { JE().loadTranslations = async () => ({ ...translations }); node.onload?.(); });
    } else if (path.endsWith('/contracts/bootstrap.js')) {
      queueMicrotask(() => { h.load('contracts/bootstrap.js'); node.onload?.(); });
    } else if (path.endsWith('/bundle.js')) {
      const g = address.searchParams.get('g');
      const ids = g === null ? null : g.split(',');
      const index = requests.length;
      requests.push({ ids, url: node.src, priority: node.getAttribute('fetchpriority') || '', currentSettings: JE().currentSettings, loadSettings: JE().loadSettings });
      const plan = bundle?.(ids, index) || {};
      Promise.resolve(plan.hold).then(() => {
        arrivals.push(ids ? ids.join(',') : 'whole');
        if (plan.fail) { node.onerror?.(new h.window.Event('error')); return; }
        if (plan.other) { h.window.__JE_OTHER_BUILD = '1.2.4'; node.onload?.(); return; }
        if (ids && !plan.whole) {
          const defined = h.window.__JE_BUNDLES = h.window.__JE_BUNDLES || {};
          for (const id of plan.define || ids) {
            const names = groupScripts(id);
            defined[id] = { total: names.length, modules: names.map(name => () => execute(name)) };
          }
        } else {
          const names = plan.whole || manifest;
          h.window.__JE_BUNDLE_TOTAL = names.length;
          h.window.__JE_BUNDLE_MODULES = names.map(name => () => execute(name));
        }
        node.onload?.();
      });
    } else {
      const name = path.split('/js/')[1];
      queueMicrotask(() => {
        // A module, or a script of the start a test runs for real.
        if (!manifest.includes(name) && realSet.has(name)) execute(name);
        else if (name === 'others/splashscreen.js') JE().initializeSplashScreen ??= () => {}; // The loader looks for what it leaves behind.
        if (manifest.includes(name)) {
          files.push({ name, async: node.async });
          const answer = file?.(name) || 'ok';
          if (answer === 'other') h.window.__JE_OTHER_BUILD = '1.2.4';
          else if (answer !== 'ok' && answer !== 'page') { node.onerror?.(new h.window.Event('error')); return; }
          else if (answer === 'ok') execute(name); // A web page loads and is no script.
        }
        node.onload?.();
      });
    }
    return result;
  };
  beforeLoader?.(h.window);
  h.load('plugin.js');
  return {
    ...h, log, calls, requests, files, fetched, scripts, arrivals, registrations, ids: USER_IDS,
    /** What the loader fetched itself for the saved sign-in, and what it asked the host's client for ("user": its user record). */
    early: earlyRequests, hostRequests,
    /** The host has checked the saved server and signs in: as the saved user with the saved token unless the test says otherwise. */
    signIn({ user: name = stored?.user ?? 'user-a', token: value = 'stored-token', server = 'server-a' } = {}) {
      saveSignIn({ user: name, AccessToken: value, Id: server });
      user = name; token = value; serverId = server;
    },
    get plugin() { return JE(); },
    get user() { return user; },
    /** Changes the signed-in user without telling the session module (as the host does before its check runs). */
    setUser(name) { user = name; },
    /** Changes the signed-in user and lets the real session module notice. */
    switchUser(name) { user = name; JE().session.checkNow('test'); },
    /** The `g=` lists asked for so far ("whole" for the route without one). */
    get asked() { return requests.map(request => (request.ids ? request.ids.join(',') : 'whole')); },
    /** Boots and waits until JE.initialized and every batch asked for has run. */
    async booted() { await until(() => JE().initialized === true, 'JE.initialized was never set'); await JE().loader.settled(); },
    /** Changes the address the way the host router does and waits for the loader's navigation work to finish. */
    async navigate(hash) {
      const before = requests.length;
      h.window.location.hash = hash;
      await new Promise(resolve => h.window.addEventListener('hashchange', resolve, { once: true }));
      await JE().loader.settled();
      return requests.slice(before);
    }
  };
}
