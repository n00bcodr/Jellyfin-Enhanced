// je-test: with admin-cfg-3
// What waits for Apply: applying and discarding it, and leaving the page while something is not saved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { change, shareConfigPage } from '../../helpers/config-page.mjs';
import { filled } from '../../helpers/config-page-filled.mjs';
import { flip, saved, click, typeInto } from '../../helpers/config-page-autosave.mjs';

const openPage = shareConfigPage();

test('server addresses, keys, maintenance mode and usage statistics wait for Apply', async (t) => {
    const page = await openPage(t, filled);
    const { window, document } = page;
    const key = document.getElementById('JellyseerrApiKey');
    key.value = 'new-key';
    key.dispatchEvent(new window.Event('change', { bubbles: true }));
    await saved(page);
    assert.deepEqual(page.patches, []);
    assert.equal(document.getElementById('jeHeld').hidden, false);
    await click(page, document.getElementById('jeApplyBtn'));
    assert.equal(page.server.config.JellyseerrApiKey, 'new-key');
    assert.equal(document.getElementById('jeHeld').hidden, true);
    assert.equal(document.getElementById('jeChangesBar').hidden, true, 'an applied change is not offered for undo');
});

test('a double click on Apply asks once', async (t) => {
    const page = await openPage(t, filled);
    let asked = 0;
    page.window.JEAdmin.confirm = async () => { asked++; return true; };
    typeInto(page, 'JellyseerrApiKey', 'new-key');
    await saved(page);
    const button = page.document.getElementById('jeApplyBtn');
    button.click();
    button.click();
    await saved(page);
    assert.equal(asked, 1);
    assert.equal(page.server.config.JellyseerrApiKey, 'new-key');
});

test('a Seerr address without http:// is refused at once, not stored as no address at all', async (t) => {
    const page = await openPage(t, { ...filled, JellyseerrUrls: 'http://seerr.test:5055' });
    const problem = () => page.document.getElementById('jeChangesText').textContent;
    for (const typo of ['seerr.test:5055', 'http://seerr.test:5055x']) {
        typeInto(page, 'jellyseerrUrls', typo);
        typeInto(page, 'JellyseerrApiKey', 'new-key');
        await saved(page);
        assert.match(problem(), /Seerr URL\(s\) not saved: \S+ is not an address that starts with http/);
        await click(page, page.document.getElementById('jeApplyBtn'));
        assert.deepEqual(page.patches, [], 'the key waits for its address');
        assert.equal(page.document.getElementById('jellyseerrUrls').value, typo);
    }
    typeInto(page, 'jellyseerrUrls', 'http://seerr.test:5056');
    await saved(page);
    assert.doesNotMatch(problem(), /not saved/);
    await click(page, page.document.getElementById('jeApplyBtn'));
    assert.deepEqual([page.server.config.JellyseerrUrls, page.server.config.JellyseerrApiKey], ['http://seerr.test:5056', 'new-key']);
});

test('a Seerr address an older version stored without http:// holds nothing back', async (t) => {
    const page = await openPage(t, { ...filled, JellyseerrUrls: 'seerr.local\nhttp://seerr.test:5055' });
    typeInto(page, 'JellyseerrApiKey', 'new-key');
    await saved(page);
    await click(page, page.document.getElementById('jeApplyBtn'));
    assert.deepEqual(page.patches.map(({ Changes }) => Changes), [{ JellyseerrApiKey: 'new-key' }]);
    typeInto(page, 'jellyseerrUrls', 'seerr.local\nhttp://seerr.test:5056');
    await saved(page);
    await click(page, page.document.getElementById('jeApplyBtn'));
    assert.equal(page.server.config.JellyseerrUrls, 'http://seerr.test:5056');
});

test('Seerr tag patterns wait for Apply, survive reload and report the rejected line', async (t) => {
    const page = await openPage(t, filled);
    const id = 'jellyseerrAllowedTagExclusionPatterns';
    const patterns = '^JE Arr Tag: \\d+-.+$\n^library:(movies|series)-\\d+$';
    typeInto(page, id, patterns);
    await saved(page);
    assert.deepEqual(page.patches, []);
    await click(page, page.document.getElementById('jeApplyBtn'));
    const reloaded = await openPage(t, page.server.config);
    assert.equal(reloaded.document.getElementById(id).value, patterns);

    const send = reloaded.window.ApiClient.ajax;
    reloaded.window.ApiClient.ajax = async (options) => {
        if (options.type === 'POST' && JSON.parse(options.data).Changes.JellyseerrAllowedTagExclusionPatterns === 'first\n[') {
            throw { status: 400, json: async () => ({ error: 'Invalid Seerr allowed tag regex on line 2.' }) };
        }
        return send(options);
    };
    typeInto(reloaded, id, 'first\n[');
    await saved(reloaded);
    await click(reloaded, reloaded.document.getElementById('jeApplyBtn'));
    assert.match(reloaded.document.getElementById('jeChangesText').textContent, /line 2/);
    assert.equal(reloaded.server.config.JellyseerrAllowedTagExclusionPatterns, patterns);
    typeInto(reloaded, id, '');
    await saved(reloaded);
    await click(reloaded, reloaded.document.getElementById('jeApplyBtn'));
    assert.equal(reloaded.server.config.JellyseerrAllowedTagExclusionPatterns, '');
});

test('Discard puts back what is stored', async (t) => {
    const page = await openPage(t, filled);
    const on = flip(page, 'maintenanceModeEnabled');
    await saved(page);
    assert.deepEqual(page.patches, []);
    await click(page, page.document.getElementById('jeDiscardBtn'));
    assert.equal(page.document.getElementById('maintenanceModeEnabled').checked, !on);
    assert.equal(page.document.getElementById('jeHeld').hidden, true);
});

test('leaving the page is questioned only while something is not saved', async (t) => {
    const page = await openPage(t, filled);
    const { window, document } = page;
    const leaving = () => { const e = new window.Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; };
    // Past the once a second look at the form, which takes in what filled in after loading.
    const quiet = async () => { await new Promise((r) => setTimeout(r, 1700)); await page.settle(); };
    await quiet();
    assert.equal(leaving(), false);
    // Typed, and the box not left yet: no change event has fired.
    document.getElementById('JellyseerrApiKey').value = 'half-typed';
    assert.equal(leaving(), true);
    await click(page, document.getElementById('jeDiscardBtn'));
    await quiet();
    assert.equal(leaving(), false);
    flip(page, 'showFileSizes');
    assert.equal(leaving(), true, 'the save has not been sent yet');
    await saved(page);
    assert.equal(leaving(), false);
});

test('maintenance mode can be switched on again after the server switched it off', async (t) => {
    const page = await openPage(t, { ...filled, MaintenanceModeEnabled: true });
    // The timed window ends while the page is open, and an unrelated change is saved.
    page.server.config.MaintenanceModeEnabled = false;
    flip(page, 'showFileSizes');
    await saved(page);
    assert.equal(page.document.getElementById('maintenanceModeEnabled').checked, false);
    flip(page, 'maintenanceModeEnabled');
    await saved(page);
    assert.equal(page.document.getElementById('maintenanceModeEnabled').checked, true);
    assert.equal(page.document.getElementById('jeHeld').hidden, false, 'it waits for Apply');
});

for (const damaged of ['{broken', '[null]', '[{"Name":"TV","Url":8989}]']) test(`resetting an unreadable instance list waits for Apply, which stores an empty one: ${damaged}`, async (t) => {
    const page = await openPage(t, { ...filled, SonarrInstances: damaged });
    const { document } = page;
    const banner = () => document.querySelector('[data-arr-corrupt="sonarr"]');
    const reset = async () => { banner().querySelector('button').click(); await saved(page); };
    assert.ok(banner(), `the list can be reset; the page says: ${document.getElementById('jeChangesText').textContent}`);
    await reset();
    assert.equal(banner(), null);
    assert.equal(document.getElementById('jeHeld').hidden, false, 'it waits for Apply');
    assert.equal(page.server.config.SonarrInstances, damaged);
    await click(page, document.getElementById('jeDiscardBtn'));
    assert.ok(banner(), 'Discard keeps the stored value');
    await reset();
    await click(page, document.getElementById('jeApplyBtn'));
    assert.equal(page.server.config.SonarrInstances, '[]');
    assert.equal(page.server.config.SonarrUrl, '');
    assert.equal(page.server.config.RadarrInstances, filled.RadarrInstances);
    assert.equal(document.getElementById('jeHeld').hidden, true);
});

test('applying does not hide that another change was refused', async (t) => {
    const page = await openPage(t, filled);
    const send = page.window.ApiClient.ajax;
    page.window.ApiClient.ajax = async (o) => {
        if (o.type === 'POST' && 'ShowFileSizes' in (JSON.parse(o.data).Changes ?? {})) throw { status: 400, json: async () => ({ error: 'not accepted here' }) };
        return send(o);
    };
    flip(page, 'showFileSizes');
    typeInto(page, 'JellyseerrApiKey', 'new-key');
    await saved(page);
    await click(page, page.document.getElementById('jeApplyBtn'));
    assert.equal(page.server.config.JellyseerrApiKey, 'new-key');
    assert.equal(page.document.getElementById('jeHeld').hidden, true);
    assert.match(page.document.getElementById('jeChangesText').textContent, /Show file sizes was not saved: not accepted here/);
});

const alone = [['bazarrUrl', 'BazarrUrl', 'bazarr:6767', '/bazarr'], ['shokoUrl', 'ShokoUrl', '10.0.0.2:8111', 'https://shoko.test'], ['reviewTranslationUrl', 'ReviewTranslationUrl', 'translate.test', 'http://translate.test:5000']];
test('an address of Bazarr, Shoko or LibreTranslate without http:// is refused, one that is stored already holds nothing back', async (t) => {
    const page = await openPage(t, { ...filled, BazarrUrl: 'http://bazarr.test', ShokoUrl: 'http://shoko.test', ReviewTranslationUrl: 'old.test:5000' });
    const problem = () => page.document.getElementById('jeChangesText').textContent;
    for (const [id, name, typo, right] of alone) {
        typeInto(page, id, typo);
        await saved(page);
        assert.ok(problem().includes(`not saved: ${typo} is not an address that starts with http`), problem());
        assert.notEqual(page.server.config[name], typo);
        typeInto(page, id, right);
        await saved(page);
        assert.doesNotMatch(problem(), /not saved/);
        await click(page, page.document.getElementById('jeApplyBtn'));
        assert.equal(page.server.config[name], right);
    }
});

// What the two triggers of the automatic movie requests need before anybody can switch them.
const requesting = { ...filled, JellyseerrEnabled: true, JellyseerrUrls: 'http://seerr.test:5055', JellyseerrApiKey: 'key', TMDB_API_KEY: 'key', AutoMovieRequestEnabled: true, AutoMovieRequestTriggerType: 'OnMinutesWatched' };
test('automatic movie requests without any trigger are not taken for switched off', async (t) => {
    const page = await openPage(t, requesting);
    const problem = () => page.document.getElementById('jeChangesText').textContent;
    const typeKey = (key) => {
        const field = page.document.getElementById('TMDB_API_KEY');
        field.value = key;
        field.dispatchEvent(new page.window.Event('input', { bubbles: true }));
        typeInto(page, 'TMDB_API_KEY', key);
        return saved(page);
    };
    flip(page, 'autoMovieRequestTriggerOnMinutesWatched');
    await saved(page);
    assert.match(problem(), /need a trigger: turn on "When movie starts" or "After X minutes watched"/);
    assert.equal(page.server.config.AutoMovieRequestTriggerType, 'OnMinutesWatched');
    flip(page, 'autoMovieRequestTriggerOnStart');
    await saved(page);
    assert.doesNotMatch(problem(), /need a trigger/);
    assert.equal(page.server.config.AutoMovieRequestTriggerType, 'OnStart');
    flip(page, 'autoMovieRequestTriggerOnStart');
    await saved(page);
    assert.match(problem(), /need a trigger/);
    await typeKey('');
    assert.equal(page.document.getElementById('autoMovieRequestTriggerOnStart').disabled, true);
    assert.doesNotMatch(problem(), /need a trigger/, 'nobody is sent to switches that wait for the key');
    await typeKey('key');
    assert.match(problem(), /need a trigger/);
    flip(page, 'autoMovieRequestEnabled');
    await saved(page);
    assert.doesNotMatch(problem(), /need a trigger/, 'switched off, they need none');
    assert.equal(page.server.config.AutoMovieRequestEnabled, false);
});

test('what cannot be saved holds back what belongs to it, and no change of another service', async (t) => {
    const instances = JSON.stringify([{ Name: 'TV', Url: 'http://sonarr.test:8989', ApiKey: 'tv-key', UrlMappings: '', Enabled: true }]);
    const page = await openPage(t, { ...requesting, SonarrInstances: instances });
    const { document, server } = page;
    const problem = () => document.getElementById('jeChangesText').textContent;
    const apply = async () => { await saved(page); await click(page, document.getElementById('jeApplyBtn')); };
    // A missing trigger has nothing to do with a key.
    flip(page, 'autoMovieRequestTriggerOnMinutesWatched');
    typeInto(page, 'mdblistApiKey', 'list-1');
    await apply();
    assert.equal(server.config.MdblistApiKey, 'list-1');
    assert.equal(document.getElementById('jeHeld').hidden, true);
    assert.match(problem(), /need a trigger/, 'and it is still said');
    // A mistyped address keeps its own key waiting.
    typeInto(page, 'jellyseerrUrls', 'seerr.test:5056');
    typeInto(page, 'JellyseerrApiKey', 'new-key');
    typeInto(page, 'mdblistApiKey', 'list-2');
    await apply();
    assert.deepEqual([server.config.MdblistApiKey, server.config.JellyseerrApiKey], ['list-2', 'key']);
    assert.equal(document.getElementById('jeHeld').hidden, false, 'the key goes on waiting');
    assert.match(problem(), /Seerr URL\(s\) not saved/);
    // So does an instance without its address, and Seerr is applied beside it.
    typeInto(page, 'jellyseerrUrls', 'http://seerr.test:5056');
    change(page.window, document.querySelector('#sonarrInstancesList .arr-instance-url'), '');
    await apply();
    assert.deepEqual([server.config.JellyseerrUrls, server.config.JellyseerrApiKey, server.config.SonarrInstances], ['http://seerr.test:5056', 'new-key', instances]);
    assert.equal(document.getElementById('jeHeld').hidden, false);
    assert.match(problem(), /Not applied.*"TV"/s);
});

/** Has the server refuse, or fail for, what `answer` returns something for. */
const answerApply = (page, answer) => {
    const send = page.window.ApiClient.ajax;
    page.window.ApiClient.ajax = async (o) => {
        const error = o.type === 'POST' && o.url.endsWith('/admin/settings') ? answer(JSON.parse(o.data).Changes, JSON.parse(o.data).Expected ?? {}) : undefined;
        if (error) throw error;
        return send(o);
    };
};
const refuse = (error) => ({ status: 400, json: async () => ({ error }) });

test('what only the server refuses holds back what belongs to it, and no change of another service', async (t) => {
    const page = await openPage(t, { ...filled, LeavingSoonMaintainerrUrl: 'http://maintainerr.test:6246', LeavingSoonMaintainerrApiKey: 'old', JellyseerrAllowedTagExclusionPatterns: '' });
    const { document, server } = page;
    const problem = () => document.getElementById('jeChangesText').textContent;
    const apply = async () => { await saved(page); await click(page, document.getElementById('jeApplyBtn')); };
    answerApply(page, (changes) => (changes.LeavingSoonMaintainerrUrl === 'maintainerr:6246' ? refuse('Maintainerr URL is not an address.')
        : changes.JellyseerrAllowedTagExclusionPatterns === '[' ? refuse('Invalid pattern on line 1.') : undefined));
    typeInto(page, 'LeavingSoonMaintainerrUrl', 'maintainerr:6246');
    typeInto(page, 'LeavingSoonMaintainerrApiKey', 'new-key');
    typeInto(page, 'jellyseerrAllowedTagExclusionPatterns', '[');
    typeInto(page, 'mdblistApiKey', 'list-1');
    typeInto(page, 'maintenanceModeMessage', 'Back at noon');
    await apply();
    assert.deepEqual([server.config.MdblistApiKey, server.config.MaintenanceModeMessage], ['list-1', 'Back at noon']);
    assert.deepEqual([server.config.LeavingSoonMaintainerrUrl, server.config.LeavingSoonMaintainerrApiKey, server.config.JellyseerrAllowedTagExclusionPatterns], ['http://maintainerr.test:6246', 'old', ''], 'a key never goes to the old address');
    assert.match(problem(), /Not applied: Maintainerr URL is not an address\. Invalid pattern on line 1\./);
    assert.equal(document.getElementById('jeHeld').hidden, false);
    assert.doesNotMatch(document.getElementById('jeHeld').textContent, /MDBList|Banner/i, 'what is applied waits no longer');
    typeInto(page, 'LeavingSoonMaintainerrUrl', 'http://maintainerr.test:6247');
    typeInto(page, 'jellyseerrAllowedTagExclusionPatterns', '');
    await apply();
    assert.deepEqual([server.config.LeavingSoonMaintainerrUrl, server.config.LeavingSoonMaintainerrApiKey], ['http://maintainerr.test:6247', 'new-key']);
    assert.equal(document.getElementById('jeHeld').hidden, true);
});

test('when the server stops answering in the middle, what it stored waits no longer and the rest does', async (t) => {
    const page = await openPage(t, { ...filled, JellyseerrAllowedTagExclusionPatterns: '' });
    const { document, server } = page;
    let posts = 0;
    answerApply(page, () => (++posts === 1 ? refuse('no') : posts === 3 ? { status: 503 } : undefined));
    typeInto(page, 'JellyseerrApiKey', 'new-key');
    typeInto(page, 'mdblistApiKey', 'list-1');
    await saved(page);
    await click(page, document.getElementById('jeApplyBtn'));
    const stored = ['JellyseerrApiKey', 'MdblistApiKey'].filter((name) => server.config[name] !== filled[name]);
    assert.equal(stored.length, 1);
    const waits = document.getElementById('jeHeld').textContent;
    assert.equal(/MDBList/i.test(waits), stored[0] !== 'MdblistApiKey', waits);
    assert.match(document.getElementById('jeChangesText').textContent, /Not everything was applied/);
});

test('after keeping what somebody else saved, nothing is said about an instance that is gone from the screen', async (t) => {
    const instances = JSON.stringify([{ Name: 'TV', Url: 'http://sonarr.test:8989', ApiKey: 'tv-key', UrlMappings: '', Enabled: true }]);
    const page = await openPage(t, { ...filled, SonarrInstances: instances });
    const { window, document, server } = page;
    window.JEAdmin.confirm = async (message) => !/Changed elsewhere/.test(message);
    change(window, document.querySelector('#sonarrInstancesList .arr-instance-url'), '');
    typeInto(page, 'mdblistApiKey', 'mine');
    await saved(page);
    server.config.MdblistApiKey = 'theirs';
    await click(page, document.getElementById('jeApplyBtn'));
    await saved(page);
    assert.equal(document.getElementById('mdblistApiKey').value, 'theirs');
    assert.equal(document.querySelector('#sonarrInstancesList .arr-instance-url').value, 'http://sonarr.test:8989');
    assert.doesNotMatch(document.getElementById('jeChangesText').textContent, /Not applied/);
});

test('an address that was refused and its key are given up together when somebody else\'s change is kept', async (t) => {
    const page = await openPage(t, { ...filled, JellyseerrUrls: 'http://seerr.test:5055' });
    const { window, document, server } = page;
    window.JEAdmin.confirm = async (message) => !/Changed elsewhere/.test(message);
    typeInto(page, 'jellyseerrUrls', 'seerr.new:5055');
    typeInto(page, 'JellyseerrApiKey', 'new-key');
    typeInto(page, 'mdblistApiKey', 'mine');
    await saved(page);
    server.config.MdblistApiKey = 'theirs';
    await click(page, document.getElementById('jeApplyBtn'));
    await saved(page);
    assert.deepEqual(['mdblistApiKey', 'jellyseerrUrls', 'JellyseerrApiKey'].map((id) => document.getElementById(id).value), ['theirs', 'http://seerr.test:5055', filled.JellyseerrApiKey]);
    assert.equal(document.getElementById('jeHeld').hidden, true);
});

test('whether to overwrite is asked once, also when the settings are then tried one service after the other', async (t) => {
    const page = await openPage(t, filled);
    const { window, document, server } = page;
    const asked = [];
    window.JEAdmin.confirm = async (message) => { asked.push(/Changed elsewhere/.test(message) ? 'overwrite' : 'apply'); return true; };
    answerApply(page, (changes, expected) => (changes.LeavingSoonMaintainerrUrl && !('MdblistApiKey' in changes && 'MdblistApiKey' in expected) ? refuse('Maintainerr URL is not an address.') : undefined));
    typeInto(page, 'LeavingSoonMaintainerrUrl', 'maintainerr:6246');
    typeInto(page, 'mdblistApiKey', 'mine');
    await saved(page);
    server.config.MdblistApiKey = 'theirs';
    await click(page, document.getElementById('jeApplyBtn'));
    await saved(page);
    assert.deepEqual(asked, ['apply', 'overwrite']);
    assert.equal(server.config.MdblistApiKey, 'mine');
});

test('Apply asks only about what it can apply', async (t) => {
    const instances = JSON.stringify([{ Name: 'TV', Url: 'http://sonarr.test:8989', ApiKey: 'tv-key', UrlMappings: '', Enabled: true }]);
    const page = await openPage(t, { ...filled, SonarrInstances: instances, JellyseerrUrls: 'http://seerr.test:5055' });
    const asked = [];
    page.window.JEAdmin.confirm = async (message) => { asked.push(message); return true; };
    // An instance without its address, and nothing else: the reason is told without a question.
    change(page.window, page.document.querySelector('#sonarrInstancesList .arr-instance-url'), '');
    await saved(page);
    for (const time of ['once', 'twice']) {
        await click(page, page.document.getElementById('jeApplyBtn'));
        assert.deepEqual(asked, [], time);
        assert.equal(page.document.getElementById('jeChangesText').textContent.split('Not applied').length, 2, 'told once');
        assert.match(page.document.getElementById('jeChangesText').textContent, /"TV"/);
    }
    typeInto(page, 'jellyseerrUrls', 'seerr.test:5056');
    typeInto(page, 'JellyseerrApiKey', 'new-key');
    typeInto(page, 'mdblistApiKey', 'list-1');
    await saved(page);
    await click(page, page.document.getElementById('jeApplyBtn'));
    assert.equal(asked.length, 1);
    assert.match(asked[0], /MDBList/i);
    assert.doesNotMatch(asked[0], /Seerr|Sonarr/);
    const { MdblistApiKey, JellyseerrApiKey, SonarrInstances } = page.server.config;
    assert.deepEqual([MdblistApiKey, JellyseerrApiKey, SonarrInstances], ['list-1', filled.JellyseerrApiKey, instances]);
    assert.match(page.document.getElementById('jeChangesText').textContent, /Seerr URL\(s\) not saved.*Not applied.*"TV"/s, 'why the others wait');
});
