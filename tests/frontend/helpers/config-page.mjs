// Boots the real admin configuration page over a fake server holding one plugin configuration (upstream ab096caf's
// helper). Here the page is the generated configPage.html with its typed scripts and the served jeAdmin.js, as
// tests/frontend/helpers/admin-config-page.mjs boots it.
import { bootGenerated, clone, pageHtml, settle, sharePage } from './admin-config-page.mjs';
import { until } from './runtime/clock.mjs';

export { clone };
export const change = (window, el, value) => { el.value = value; el.dispatchEvent(new window.Event('change', { bubbles: true })); };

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
    if (path.endsWith('/jellyseerr/radarr')) return [{ id: 2, name: 'Radarr', seerrMark: 'SEERR' }];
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
 * Wait until the page has nothing left to save: it is not saving, and would let the administrator leave. What waits for
 * Apply and what was refused stay as they are.
 */
export async function atRest(window) {
    const { document } = window;
    const pending = () => {
        if (document.getElementById('jeUndoBtn')?.disabled) return true;
        if (!document.getElementById('jeHeld')?.hidden || document.querySelector('.je-changes-warn:not(#jeHeld)')) return false;
        const leaving = new window.Event('beforeunload', { cancelable: true });
        window.dispatchEvent(leaving);
        return leaving.defaultPrevented;
    };
    await until(() => !pending(), 'the page never finished saving', { within: 20_000 });
    await settle(window);
}

const serverAnswers = ({ lists = 'ok', respond } = {}) => ({
    ajax: (request) => (request.type === 'GET' || !request.type ? respond?.(request.url) ?? answer(lists, get(request.url)) : undefined),
    getJSON: (url) => respond?.(url) ?? answer(lists, get(url)),
    getUsers: () => answer(lists, [{ Id: serverLists.userId, Name: 'Pat' }]),
});
const globals = { jeCdnUrl: (subpath) => `http://jf.test/JellyfinEnhanced/cdn/${subpath}` };
/** The administrator agrees to everything, or with `confirms: 'shown'` is asked; alerts are dropped, or with `alerts: 'shown'` drawn by the page. */
const dialogs = ({ alerts, confirms } = {}) => (window) => {
    if (confirms !== 'shown') window.JEAdmin.confirm = async () => true;
    if (alerts !== 'shown') window.JEAdmin.alert = async () => {};
};

/**
 * A new page loaded over `stored`. `save()` saves what was changed, applying what waits for Apply, and returns what the
 * server then holds. `options.globals` are further browser globals, such as JellyfinEnhanced; `options.prepare(window)` runs before the page is read. `patches` has each POST admin/settings; `puts` one copy of the server's configuration per write.
 */
export async function bootConfigPage(t, stored, options) {
    const h = bootGenerated({ saved: stored, ...serverAnswers(options), globals: { ...globals, ...options?.globals }, prepare: options?.prepare });
    t.after(() => h.close());
    await h.ready();
    dialogs(options)(h.window);
    h.show();
    await settle(h.window, 60);
    return over(h);
}

/**
 * bootConfigPage on a page this file's tests hand on (see sharePage): for tests that do not ask what the page does with
 * the lists it reads when it starts, which are 'ok' here. Call it once in a file, outside the tests.
 */
export function shareConfigPage(extra) {
    const start = extra ? { ...serverAnswers(), globals: { ...globals, ...extra.globals }, ...(extra.prepare ? { prepare: extra.prepare } : {}) } : { ...serverAnswers(), globals };
    const shown = sharePage(start, { poolKey: extra ? null : 'config-page' });
    return async (t, stored, options) => over(await shown(t, { saved: stored, ...serverAnswers(options), prepare: dialogs(options), wait: 60 }));
}

function over({ window, document, server, identity, calls }) {
    const submit = async () => {
        document.getElementById('JellyfinEnhancedForm').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        await settle(window);
        await atRest(window);
    };
    const save = async () => {
        await submit();
        if (!document.getElementById('jeHeld').hidden) {
            document.getElementById('jeApplyBtn').click();
            await settle(window);
            await atRest(window);
        }
        return clone(server.config);
    };
    return { window, document, server, identity, puts: calls.puts, patches: calls.patches, submit, save, settle: () => settle(window) };
}
