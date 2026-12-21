// Boots the real admin configuration page over a fake server holding one plugin configuration (upstream ab096caf's
// helper). Here the page is the generated configPage.html with its typed scripts and the served jeAdmin.js, as
// tests/frontend/helpers/admin-config-page.mjs boots it.
import assert from 'node:assert/strict';

import { bootGenerated, clone, pageHtml, settle } from './admin-config-page.mjs';

export { clone };

/** The page's markup and its scripts: in the rewrite both are in the generated configPage.html. */
export const pageSource = () => pageHtml();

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

/** The page loaded over `stored`. `save()` presses Save and returns the configuration the page sent. */
export async function bootConfigPage(t, stored, { lists = 'ok', respond } = {}) {
    const h = bootGenerated({
        saved: stored,
        ajax: (request) => (request.type === 'GET' || !request.type ? respond?.(request.url) ?? answer(lists, get(request.url)) : undefined),
        getJSON: (url) => respond?.(url) ?? answer(lists, get(url)),
        getUsers: () => answer(lists, [{ Id: serverLists.userId, Name: 'Pat' }]),
        globals: { jeCdnUrl: (subpath) => `http://jf.test/JellyfinEnhanced/cdn/${subpath}` },
    });
    t.after(() => h.close());
    await h.ready();
    h.window.JEAdmin.confirm = async () => true;
    // Alerts stay: the page draws them in the document, where the refused-save tests read them.
    h.show();
    await settle(h.window, 60);
    const puts = h.calls.puts;
    const save = async () => {
        const before = puts.length;
        h.document.getElementById('JellyfinEnhancedForm').dispatchEvent(new h.window.Event('submit', { bubbles: true, cancelable: true }));
        await settle(h.window, 120);
        assert.ok(puts.length > before, 'Save sent the configuration');
        return puts.at(-1);
    };
    return { window: h.window, document: h.document, server: h.server, puts, save };
}
