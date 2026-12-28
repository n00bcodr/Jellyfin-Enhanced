// je-test: with admin-cfg-1
// Saving as settings are changed: what is sent, and what is left alone or reported.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shareConfigPage, serverLists } from '../../helpers/config-page.mjs';
import { filled } from '../../helpers/config-page-filled.mjs';
import { flip, saved, click, rows, typeInto, holdReads, until } from '../../helpers/config-page-autosave.mjs';

const openPage = shareConfigPage();

test('a change saves by itself, naming only what changed and the value it replaced', async (t) => {
    const page = await openPage(t, filled);
    const on = flip(page, 'showFileSizes');
    await saved(page);
    assert.deepEqual(page.patches, [{ Changes: { ShowFileSizes: on }, Expected: { ShowFileSizes: !on } }]);
    assert.match(page.document.getElementById('jeChangesText').textContent, /Show file sizes.*saved/);
});

test('a switch is saved at once and without reading the settings again; the next ones within a moment are saved together', async (t) => {
    const page = await openPage(t, filled);
    const { window } = page;
    let reads = 0;
    const read = window.ApiClient.getPluginConfiguration;
    window.ApiClient.getPluginConfiguration = (...args) => { reads++; return read(...args); };
    const delays = [];
    const original = window.setTimeout;
    window.setTimeout = (run, ms, ...rest) => { delays.push(ms); return original.call(window, run, ms, ...rest); };
    const waited = (change) => { delays.length = 0; change(); return delays[0]; };
    assert.equal(waited(() => flip(page, 'showFileSizes')), 0);
    await until('it is saved', () => page.patches.length === 1);
    await page.settle();
    assert.equal(waited(() => flip(page, 'showAudioLanguages')), 400);
    assert.equal(waited(() => typeInto(page, 'DefaultLanguage', '')), 400);
    await saved(page);
    assert.deepEqual(page.patches.map((p) => Object.keys(p.Changes).sort()), [['ShowFileSizes'], ['DefaultLanguage', 'ShowAudioLanguages']]);
    assert.equal(reads, 0);
});

test('the look for changes every second does not search the form again; a control that came is looked at too', async (t) => {
    const page = await openPage(t, filled);
    const { document, window } = page;
    const form = document.getElementById('JellyfinEnhancedForm');
    const look = () => form.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));   // it looks before the first touch as well
    look();
    let searched = 0;
    const { querySelectorAll } = form;
    form.querySelectorAll = (...args) => { searched++; return querySelectorAll.apply(form, args); };
    t.after(() => { delete form.querySelectorAll; });
    for (let i = 0; i < 5; i++) look();
    assert.equal(searched, 0);
    const added = Object.assign(document.createElement('input'), { id: 'addedLate' });
    form.append(added);
    look();
    assert.ok(searched > 0, 'found anew');
    searched = 0;
    look();
    assert.equal(searched, 0);
    added.remove();
});

test('undoing a change made over another administrator\'s restores theirs', async (t) => {
    const page = await openPage(t, filled);
    page.window.JEAdmin.confirm = async () => true;
    page.server.config.DefaultLanguage = 'en';
    typeInto(page, 'DefaultLanguage', '');
    await saved(page);
    assert.equal(page.server.config.DefaultLanguage, '');
    await click(page, page.document.getElementById('jeUndoBtn'));
    assert.equal(page.server.config.DefaultLanguage, 'en');
});

test('a setting the server refuses is named and does not hold back the others', async (t) => {
    const page = await openPage(t, filled);
    const send = page.window.ApiClient.ajax;
    page.window.ApiClient.ajax = async (o) => {
        if (o.type === 'POST' && 'ShowFileSizes' in JSON.parse(o.data).Changes) throw { status: 400, json: async () => ({ error: 'not accepted here' }) };
        return send(o);
    };
    flip(page, 'showFileSizes');
    flip(page, 'showAudioLanguages');
    await saved(page);
    assert.notEqual(page.server.config.ShowAudioLanguages, filled.ShowAudioLanguages);
    assert.equal(page.server.config.ShowFileSizes, filled.ShowFileSizes);
    assert.match(page.document.getElementById('jeChangesText').textContent, /Show file sizes was not saved: not accepted here/);
});

test('a page whose settings did not load says that nothing is saved', async (t) => {
    const page = await openPage(t, filled);
    page.window.ApiClient.getPluginConfiguration = async () => { throw new Error('down'); };
    page.document.getElementById('JellyfinEnhancedPage').dispatchEvent(new page.window.Event('pageshow'));
    await page.settle();
    assert.match(page.document.getElementById('jeChangesText').textContent, /did not load/);
    assert.equal(page.document.getElementById('jeChangesBar').hidden, false);
});

test('opening the page saves nothing when stored selections name things deleted since', async (t) => {
    const gone = '44444444444444444444444444444444';
    const page = await openPage(t, {
        ...filled,
        MaintenanceModeAffectedUsers: JSON.stringify([serverLists.userId, gone]),
        JellyseerrImportBlockedUsers: `${serverLists.userId},${gone}`,
        SpoilerAutoEnableLibraryIds: `${serverLists.libraryId},${gone}`,
    });
    await new Promise((r) => setTimeout(r, 1700));
    await saved(page);
    assert.deepEqual(page.patches, []);
    assert.equal(page.document.getElementById('jeHeld').hidden, true);
});

test('what another administrator changed meanwhile is asked about, not overwritten', async (t) => {
    const page = await openPage(t, filled);
    const select = page.document.getElementById('DefaultLanguage');
    page.server.config.DefaultLanguage = 'en';
    page.window.JEAdmin.confirm = async () => false;
    select.value = '';
    select.dispatchEvent(new page.window.Event('change', { bubbles: true }));
    await saved(page);
    assert.equal(page.server.config.DefaultLanguage, 'en');
    assert.equal(select.value, 'en', 'the page shows what is stored');
});

test('a change saved meanwhile to another setting is left alone', async (t) => {
    const page = await openPage(t, filled);
    page.server.config.ShowAudioLanguages = !filled.ShowAudioLanguages;
    flip(page, 'showFileSizes');
    await saved(page);
    assert.equal(page.server.config.ShowAudioLanguages, !filled.ShowAudioLanguages);
});

/** Answer some saves the way a test wants: `answer` returns an error to throw, or nothing to let the save through. */
const answerSaves = (page, answer) => {
    const send = page.window.ApiClient.ajax;
    page.window.ApiClient.ajax = async (o) => {
        const error = o.type === 'POST' && o.url.endsWith('/admin/settings') ? answer(JSON.parse(o.data).Changes) : undefined;
        if (error) throw error;
        return send(o);
    };
};
const refusal = { status: 400, json: async () => ({ error: 'not accepted here' }) };
const words = (page) => page.document.getElementById('jeChangesText').textContent;

test('a refusal still counts when a conflict in the same save is declined', async (t) => {
    const page = await openPage(t, filled);
    const alerts = [];
    const posts = [];
    page.window.JEAdmin.alert = async (o) => { alerts.push(typeof o === 'string' ? o : o.message); };
    // Yes to the action, no to overwriting.
    page.window.JEAdmin.confirm = async (message) => !/Changed elsewhere/.test(message);
    answerSaves(page, (changes) => ('ShowFileSizes' in changes ? refusal : undefined));
    const send = page.window.ApiClient.ajax;
    page.window.ApiClient.ajax = async (o) => { posts.push(o.url); return send(o); };
    page.server.config.DefaultLanguage = 'en';
    const on = flip(page, 'showFileSizes');
    typeInto(page, 'DefaultLanguage', '');
    page.document.getElementById('resetAllUserSettingsBtn').click(); // saves first
    await saved(page);
    assert.match(words(page), /Show file sizes was not saved: not accepted here/);
    assert.equal(page.document.getElementById('DefaultLanguage').value, 'en', 'the page shows what the other administrator stored');
    assert.equal(page.document.getElementById('showFileSizes').checked, on, 'the refused edit stays, as it does without a conflict');
    assert.deepEqual(posts.filter((url) => /reset-all-users-settings/.test(url)), [], 'what needs the settings saved is not run');
    assert.match(alerts.join(), /Show file sizes was not saved: not accepted here/);
    await saved(page);
    assert.match(words(page), /Show file sizes was not saved: not accepted here/, 'and it stays reported');
});

test('settings stored one by one before the server stopped answering are in the history', async (t) => {
    const page = await openPage(t, filled);
    let singles = 0;
    answerSaves(page, (changes) => {
        if (Object.keys(changes).length > 1) return refusal;
        return ++singles === 2 ? { status: 503 } : undefined;
    });
    flip(page, 'showFileSizes');
    flip(page, 'showAudioLanguages');
    await saved(page);
    const changed = () => ['ShowFileSizes', 'ShowAudioLanguages'].filter((name) => page.server.config[name] !== filled[name]);
    assert.equal(changed().length, 1);
    assert.match(words(page), /Some changes were not saved: the server could not be reached/);
    const [stored] = changed();
    const undo = page.document.getElementById('jeUndoBtn');
    assert.equal(undo.hidden, false, 'what was stored can be undone');
    assert.equal(page.document.querySelector('#jeChangesToggle .je-changes-count').textContent, '1');
    await click(page, undo); // saves the other one first, which is then the latest change
    assert.deepEqual(changed(), [stored]);
    await click(page, undo);
    assert.deepEqual(changed(), []);
});

test('what is changed while the page is read again after a declined conflict is saved, not dropped', async (t) => {
    const page = await openPage(t, filled);
    const answers = [false, true];
    page.window.JEAdmin.confirm = async () => answers.shift();
    page.server.config.DefaultLanguage = 'en';
    const reads = holdReads(page);
    typeInto(page, 'DefaultLanguage', '');
    await reads.waiting(); // to show what is stored
    assert.deepEqual(answers, [true], 'declined');
    flip(page, 'showAudioLanguages');
    typeInto(page, 'DefaultLanguage', 'de');
    reads.end();
    await saved(page);
    assert.equal(page.server.config.ShowAudioLanguages, !filled.ShowAudioLanguages);
    assert.equal(page.document.getElementById('showAudioLanguages').checked, !filled.ShowAudioLanguages);
    assert.deepEqual(answers, [], 'the same setting, changed again, is asked about again');
    assert.equal(page.server.config.DefaultLanguage, 'de');
});

test('the changes and their undo are gone once the page is shown to another administrator', async (t) => {
    const page = await openPage(t, filled);
    const { document, window } = page;
    const show = () => document.getElementById('JellyfinEnhancedPage').dispatchEvent(new window.Event('pageshow'));
    flip(page, 'showFileSizes');
    await saved(page);
    document.getElementById('jeChangesToggle').click();
    show();
    await page.settle();
    assert.equal(rows(document).length, 1, 'the same administrator keeps them');
    page.identity.userId = 'user-b';
    page.identity.token = 'token-b';
    const reads = holdReads(page);
    show();
    await reads.waiting();
    for (const step of ['while the settings are read', 'once they are']) {
        assert.equal(rows(document).length, 0, step);
        assert.equal(document.getElementById('jePanel').hidden, true, step);
        assert.equal(document.getElementById('jeUndoBtn').hidden, true, step);
        assert.doesNotMatch(document.getElementById('jeChanges').textContent, /Show file sizes/, step);
        reads.end();
        await page.settle();
    }
    document.getElementById('jeUndoBtn').click();
    document.getElementById('jeUndoAllBtn').click();
    await saved(page);
    assert.equal(page.server.config.ShowFileSizes, !filled.ShowFileSizes);
});

test('what waits for Apply is not shown to another administrator', async (t) => {
    const page = await openPage(t, filled);
    const { document, window } = page;
    typeInto(page, 'maintenanceModeMessage', 'Back at noon');
    await saved(page);
    assert.equal(document.getElementById('jeHeld').hidden, false);
    assert.notEqual(document.getElementById('jeHeldText').textContent, '');
    page.identity.userId = 'user-b';
    page.identity.token = 'token-b';
    const reads = holdReads(page);
    document.getElementById('JellyfinEnhancedPage').dispatchEvent(new window.Event('pageshow'));
    await reads.waiting();
    for (const step of ['while the settings are read', 'once they are']) {
        assert.equal(document.getElementById('jeHeld').hidden, true, step);
        assert.equal(document.getElementById('jeHeldText').textContent, '', step);
        reads.end();
        await page.settle();
    }
    assert.equal(document.getElementById('maintenanceModeMessage').value, filled.MaintenanceModeMessage);
    assert.deepEqual(page.patches, []);
});
