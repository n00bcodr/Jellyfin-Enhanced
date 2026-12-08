// Boots the real admin configuration page (configPage.html, jeAdmin.js, Configuration/admin/*.js and the page script)
// in jsdom over a fake server holding one plugin configuration.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';

import { jsRoot } from './harness.mjs';

export const configDir = resolve(jsRoot, '../Configuration');
export const pageHtml = readFileSync(join(configDir, 'configPage.html'), 'utf8');
export const clone = (v) => JSON.parse(JSON.stringify(v));
export const change = (window, el, value) => { el.value = value; el.dispatchEvent(new window.Event('change', { bubbles: true })); };

/** The page's own script as the server serves it: Configuration/page/*.js in name order, inside one function. */
export function pageScript() {
    const dir = join(configDir, 'page');
    const files = readdirSync(dir).filter((f) => f.endsWith('.js')).sort();
    return `(() => {\n${files.map((f) => readFileSync(join(dir, f), 'utf8')).join('\n')}\n})();\n`;
}

/** configPage.html followed by its script, for tests that look for text in either. */
export const pageSource = () => `${pageHtml}\n${pageScript()}`;

async function settle(window, rounds = 40) {
    for (let i = 0; i < rounds; i++) await new Promise((r) => window.setTimeout(r, 0));
}

// What the server holds besides the configuration. The page builds some settings' controls from these lists, so each has
// the entry the round-trip test chooses.
export const serverLists = {
    userId: '33333333333333333333333333333333',
    libraryId: '22222222222222222222222222222222',
};
const get = (url) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/MaintenanceMode/Users')) return [{ Id: serverLists.userId, Username: 'Pat' }];
    if (path.endsWith('/jellyseerr/radarr')) return [{ id: 2, name: 'Radarr' }];
    if (path.endsWith('/jellyseerr/radarr/2')) return { profiles: [{ id: 7, name: 'HD' }], rootFolders: [{ path: '/movies' }] };
    if (path.endsWith('/Library/VirtualFolders')) return [{ ItemId: serverLists.libraryId, Name: 'Movies', CollectionType: 'movies' }];
    if (path.endsWith('/Localization/Cultures')) return [{ TwoLetterISOLanguageName: 'de', DisplayName: 'German' }];
    if (path.endsWith('/JellyfinEnhanced/locales')) return ['de', 'en'];
    return [];
};

// How the lists answer: 'ok', 'empty' (success with nothing in it), 'fail', or 'hang' (still loading when Save is pressed).
const answer = (lists, value) => {
    if (lists === 'fail') return Promise.reject(new Error('unavailable'));
    if (lists === 'hang') return new Promise(() => {});
    if (lists !== 'empty') return Promise.resolve(value);
    return Promise.resolve(Array.isArray(value) ? [] : {});
};

/**
 * The page loaded over `stored`. `save()` saves what was changed, applying what waits for Apply, and returns what the
 * server then holds. `puts` has one copy of the server's configuration per write.
 */
export async function bootConfigPage(t, stored, { lists = 'ok', respond } = {}) {
    const dom = new JSDOM(pageHtml, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole(), url: 'http://jf.test/web/#/configurationpage?name=Jellyfin%20Enhanced' });
    t.after(() => dom.window.close());
    const { window } = dom;
    const { document } = window;
    const server = { config: clone(stored) };
    const puts = [];
    const patches = [];
    // POST admin/settings: refuse what moved on since it was read, else write only the named settings.
    const patch = ({ Changes, Expected }) => {
        const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
        const conflicts = Object.fromEntries(Object.keys(Changes).filter((name) => name in Expected && !same(server.config[name], Expected[name]) && !same(server.config[name], Changes[name])).map((name) => [name, server.config[name]]));
        if (Object.keys(conflicts).length) return Promise.reject({ status: 409, json: async () => ({ conflicts }) });
        patches.push(clone({ Changes, Expected }));
        Object.assign(server.config, clone(Changes));
        puts.push(clone(server.config));
        return { values: clone(Changes) };
    };
    window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
    window.scrollTo = () => {};
    window.jeCdnUrl = (subpath) => `http://jf.test/JellyfinEnhanced/cdn/${subpath}`;
    window.HTMLElement.prototype.scrollIntoView = function () {};
    window.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' });
    window.ApiClient = {
        getUrl: (path, query) => `http://jf.test/${path.replace(/^\//, '')}${query ? `?${new URLSearchParams(query)}` : ''}`,
        getPluginConfiguration: async () => clone(server.config),
        updatePluginConfiguration: async (id, body) => { puts.push(clone(body)); server.config = clone(body); return {}; },
        ajax: async (o) => {
            if (o.type === 'GET' || !o.type) return respond?.(o.url) ?? answer(lists, get(o.url));
            return o.url.includes('/admin/settings') ? patch(JSON.parse(o.data)) : {};
        },
        getJSON: async (url) => respond?.(url) ?? answer(lists, get(url)),
        fetch: async () => ({}),
        getCurrentUserId: () => 'admin',
        accessToken: () => 'token',
        serverAddress: () => 'http://jf.test',
        serverId: () => 'server',
        getCurrentUser: async () => ({ Id: 'admin', Policy: { IsAdministrator: true } }),
        getUsers: async () => answer(lists, [{ Id: serverLists.userId, Name: 'Pat' }]),
        getServerConfiguration: async () => ({}),
        getInstalledPlugins: async () => [],
        getPluginConfigurationPages: async () => [],
        getPlugins: async () => [],
    };
    window.Dashboard = { showLoadingMsg() {}, hideLoadingMsg() {}, processPluginConfigurationUpdateResult() {}, alert() {}, confirm() {}, navigate() {} };
    window.eval(readFileSync(join(configDir, 'jeAdmin.js'), 'utf8'));
    for (const name of readdirSync(join(configDir, 'admin')).filter((f) => f.endsWith('.js')).sort()) window.eval(readFileSync(join(configDir, 'admin', name), 'utf8'));
    window.JEAdmin.confirm = async () => true;
    window.JEAdmin.alert = async () => {};
    window.eval(pageScript());
    // The language list is fetched when the script runs; let it arrive before the configuration is loaded.
    await settle(window);
    document.getElementById('JellyfinEnhancedPage').dispatchEvent(new window.Event('pageshow'));
    await settle(window);
    const submit = async () => {
        document.getElementById('JellyfinEnhancedForm').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        await settle(window);
    };
    const save = async () => {
        await submit();
        if (!document.getElementById('jeHeld').hidden) {
            document.getElementById('jeApplyBtn').click();
            await settle(window);
        }
        return clone(server.config);
    };
    return { window, document, server, puts, patches, submit, save, settle: () => settle(window) };
}
