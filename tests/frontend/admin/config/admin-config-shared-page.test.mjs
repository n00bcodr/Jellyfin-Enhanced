// The tests of this folder hand one drawn settings page on (sharePage in helpers/admin-config-page.mjs) instead of
// drawing it again for each. That is only sound if nothing a test does reaches the next one, which is proved here: after
// everything is changed, opened, replaced and left running, the page is the one a new browser tab would show, and a page
// that cannot be put back is not handed on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { drawPage, rememberPage, sharePage } from '../../helpers/admin-config-page.mjs';
import { advance } from '../../helpers/runtime/clock.mjs';

delete process.env.JE_ADMIN_PAGES;                    // these are about handing on, whatever the other files do
const shown = sharePage();
const instance = name => JSON.stringify([{ Name: name, Url: `http://${name}.test:8989`, ApiKey: 'key', UrlMappings: 'http://a|http://b', Enabled: true }]);
const stored = {
    TMDB_API_KEY: 'tmdb', JellyseerrEnabled: true, JellyseerrUrls: 'http://seerr.test', JellyseerrApiKey: 'key', MdblistRatingsEnabled: true, MdblistApiKey: 'key',
    MdblistRatingsSources: 'imdb', ShowFileSizes: true, SonarrInstances: instance('Shows'), RadarrInstances: instance('Films'), ElsewhereEnabled: true, DefaultLanguage: 'de',
    MaintenanceModeEnabled: true, MaintenanceModeAffectedUsers: '["u1"]', AutoMovieRequestEnabled: true, AutoMovieRequestQualityMode: 'custom', AutoMovieRequestCustomServerId: 2,
    ReclaimerrEnabled: true, ReclaimerrUrl: 'http://reclaimerr.test', ReclaimerrToken: 'token', JellyseerrImportBlockedUsers: 'u1', SpoilerAutoEnableLibraryIds: 'l1',
};
const lists = {
    ajax: ({ url }) => (/MaintenanceMode\/Users/.test(url) ? [{ id: 'u1', username: 'Pat' }] : /VirtualFolders/.test(url) ? [{ ItemId: 'l1', Name: 'Films', CollectionType: 'movies' }]
        : /Plugins$/.test(url) ? [{ Name: 'Plugin Pages', Status: 'Active' }] : /jellyseerr\/radarr$/.test(url) ? [{ id: 2, name: 'Radarr' }]
            : /ddd\/usage/.test(url) ? { RemainingMonth: 700, LimitMonth: 900 } : /leaving-soon/.test(url) ? { Configured: true, Provider: 'reclaimerr', HomeRow: 'registered', Items: 3, Dated: 2 } : undefined),
    getUsers: () => [{ Id: 'u1', Name: 'Pat' }],
};
const refuse = () => { throw new Error('unavailable'); };

/** Leave the page in as bad a state as a test can, short of what a page is not handed on for. */
async function disturb(h) {
    const { window, document } = h;
    const fire = (element, type) => element.dispatchEvent(new window.Event(type, { bubbles: true }));
    const flip = async (id, wait = 500) => { document.getElementById(id).checked = !document.getElementById(id).checked; fire(document.getElementById(id), 'change'); await advance(wait); };
    const changed = new Set();
    for (const control of document.querySelectorAll('#JellyfinEnhancedPage input, #JellyfinEnhancedPage select, #JellyfinEnhancedPage textarea')) {
        if (control.type === 'file') continue;
        if (control.type === 'checkbox' || control.type === 'radio') control.checked = !control.checked;
        else if (control.localName === 'select') control.selectedIndex = control.options.length - 1;
        else control.value = control.type === 'number' ? '7' : 'changed';
        // Every value is changed, but the page hears of one control of each kind in each tab: a change redraws much of it.
        const kind = `${control.closest('.jellyfin-tab-content')?.id} ${control.localName} ${control.type}`;
        if (changed.has(kind)) continue;
        changed.add(kind);
        fire(control, control.localName === 'select' || control.type === 'checkbox' ? 'change' : 'input');
    }
    for (const element of document.querySelectorAll('details')) element.open = !element.open;
    for (const button of document.querySelectorAll('.jellyfin-tab-button')) if (button.dataset.tab !== 'docs') button.click();
    document.getElementById('settingsSearchInput').value = 'spoiler';
    fire(document.getElementById('settingsSearchInput'), 'input');
    await advance(400);
    fire(document.getElementById('JellyfinEnhancedForm'), 'submit');
    await advance(100);
    // Saved changes to undo, changes that wait for Apply, one the server did not take, a save that asks, and one still to be saved.
    await flip('randomButtonEnabled');
    document.getElementById('jeChangesToggle').click();
    h.answers.ajax = refuse;
    await flip('showFileSizes');
    const problem = document.getElementById('jePanelProblem').textContent;
    h.answers.ajax = undefined;
    Object.assign(h.server.config, { ShowWatchProgress: 'changed elsewhere' });
    await flip('showWatchProgress');
    const left = { undo: Number(document.querySelector('.je-changes-count').textContent), rows: document.querySelectorAll('#jeChangesList .je-changes-row').length, held: document.getElementById('jeHeldText').textContent,
        problem, asks: document.querySelector('.jea-dialog')?.textContent, saving: document.getElementById('jeUndoBtn').disabled };
    const dialog = { answer: 'none', left };
    window.JEAdmin.confirm('Still open?').then(answer => { dialog.answer = answer; });
    document.body.append(document.createElement('div'));
    document.head.append(document.createElement('style'));
    document.body.classList.add('left-behind');
    document.querySelector('#overview fieldset').remove();
    for (const text of document.querySelector('.jea-nav').querySelectorAll('span')) if (text.firstChild?.nodeType === 3) text.firstChild.data = 'changed';
    document.querySelector('.jea-nav').prepend(document.getElementById('jeStack'));
    window.leftBehind = true;
    window.localStorage.setItem('left', 'behind');
    window.sessionStorage.setItem('left', 'behind');
    window.location.hash = '#/elsewhere';
    window.ApiClient.ajax = window.fetch = window.confirm = window.JEAdmin.load = window.navigator.sendBeacon = () => { throw new Error('left behind'); };
    window.setTimeout(() => { document.body.dataset.late = 'yes'; }, 5000);
    const every = window.setInterval(() => { if (document.body.dataset.late) { window.clearInterval(every); window.late = true; } }, 100);
    await flip('showAudioLanguages', 0);
    return dialog;
}

test('a page handed on from one test to the next is the page a new one would be', async t => {
    let dialog;
    await t.test('a test leaves it in any state', async t => {
        const h = await shown(t, { saved: stored, ...lists });
        assert.ok(h.document.querySelector('.je-mm-user-cb') && h.document.querySelector('.arr-instance-card'), 'the lists are drawn');
        dialog = await disturb(h);
        assert.ok(h.document.querySelector('.jea-dialog') && !h.document.getElementById('overview').classList.contains('active'));
        const { undo, rows, held, problem, asks, saving } = dialog.left;
        assert.ok(undo > 0 && rows === undo, 'changes to undo, listed in the open history');
        assert.match(held, /\w/, 'changes that wait for Apply');
        assert.match(problem, /^Not saved: the server could not be reached/);
        assert.match(asks, /Changed elsewhere/);
        assert.ok(saving, 'and a save that has not ended');
    });
    await t.test('the next one, whose lists fail, gets it as new', async t => {
        const h = await shown(t, { saved: stored, ajax: refuse, getUsers: refuse });
        assert.ok(h.used, 'it is the same page');
        assert.deepEqual(await h.differencesFromNew(), []);
        assert.equal(dialog.answer, false, 'a dialog left open was closed, so nothing waits for it');
        await advance(6000);
        assert.deepEqual([h.document.body.dataset.late, h.window.late, h.window.leftBehind], [undefined, undefined, undefined], 'nothing the last test started is still to come');
    });
    await t.test('and so does one with nothing stored', async t => {
        const h = await shown(t);
        assert.ok(h.used);
        assert.deepEqual(await h.differencesFromNew(), []);
        assert.ok(h.calls.ajax.some(({ url }) => /Plugins$/.test(url)), 'what the page asks for is compared too');
        const settle = () => advance(2000), count = () => h.document.querySelector('.je-changes-count').textContent;
        await settle();
        assert.deepEqual(h.calls.patches, [], 'nothing changed before is saved now');
        h.document.getElementById('randomButtonEnabled').click();
        await settle();
        assert.deepEqual(h.calls.patches.map(({ Changes }) => Object.keys(Changes)), [['RandomButtonEnabled']], 'its own change is the only one saved');
        assert.equal(count(), '1', 'and the only one to undo');
        h.document.getElementById('jeUndoBtn').click();
        await settle();
        assert.deepEqual([count(), h.calls.patches.length, h.document.getElementById('jeHeld').hidden], ['0', 2, true]);
        h.identity.userId = 'user-b';
    });
    await t.test('and the one after it, which starts signed in as every test does', async t => {
        const h = await shown(t);
        assert.ok(h.used);
        assert.equal(h.identity.userId, 'user-a');
        assert.deepEqual(await h.differencesFromNew(), []);
        h.document.body.append('left behind');
        h.calls.ajax.pop();
        assert.equal((await h.differencesFromNew()).length, 2, 'the comparison sees what differs');
    });
    await t.test('one whose lists do not come has to use a new page', async t => {
        let answer;
        const never = new Promise(resolve => { answer = resolve; });
        await assert.rejects(shown(t, { getUsers: () => never }), /a page of its own/);
        answer([]);
    });
    await t.test('and so has one whose settings do not come', async t => {
        await assert.rejects(shown(t, { getConfig: async () => { throw new Error('unavailable'); } }), /a page of its own/);
    });
});

test('a page that cannot be put back is not handed on', async t => {
    const h = await drawPage();
    t.after(() => h.close());
    const { document, window } = h, reset = rememberPage(h);
    const saved = { DoesTheDogDieEnabled: true, DoesTheDogDieApiKey: 'key' };
    const leaves = {
        'an answer that has not come': () => { let come; h.answers.ajax = () => new Promise(resolve => { come = resolve; }); window.ApiClient.ajax({ url: 'x' }).catch(() => {}); return () => come([]); },
        'something that never ends': () => { const every = window.setInterval(() => {}, 1000); return () => window.clearInterval(every); },
        'the one request that measures a usage': async () => { h.server.config = saved; h.show(); await advance(40); return () => { h.calls.ajax = []; }; },
        'the Docs tab, drawn once': () => { const docs = document.getElementById('docs'), empty = docs.innerHTML; document.querySelector('.jea-nav [data-tab="docs"]').click(); return () => { docs.innerHTML = empty; }; },
        'a save that has not ended': async () => {
            h.server.config = {};
            h.show();
            await advance(40);
            let answer;
            window.JEAdmin.confirm = () => new Promise(resolve => { answer = resolve; });
            h.server.config.ShowFileSizes = 'changed elsewhere';
            document.getElementById('showFileSizes').click();
            await advance(500);
            assert.ok(answer, 'the save asks before it overwrites');
            return () => answer(false);
        },
        'the name of a Media Tags setting that was saved, which the page keeps': () => {
            document.dispatchEvent(new window.CustomEvent('je-media-tags-store', { detail: { type: 'saved', values: { TagsHideOnHover: true }, previous: { TagsHideOnHover: false } } }));
            return null;
        },
    };
    assert.equal(await reset(), true);
    for (const [what, leave] of Object.entries(leaves)) {
        const undo = await leave();
        assert.equal(await reset(), false, what);
        undo?.();
        await advance(10);
        assert.equal(await reset(), undo !== null, `${what}, and nothing else`);
    }
});
