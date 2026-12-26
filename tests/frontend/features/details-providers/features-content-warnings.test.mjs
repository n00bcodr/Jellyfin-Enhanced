// Upstream 9cb01809 (tests/frontend/features/features-content-warnings.test.mjs), re-homed with the details-providers tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../../helpers/harness.mjs';

const tick = () => new Promise(resolve => setTimeout(resolve, 20));

/** Load the content warnings module and visit one movie page through its real view handler. */
async function visit(t, settings) {
    let onView;
    const saved = [];
    const h = createHarness({
        url: 'http://jellyfin.test/web/index.html#/details?id=movie1',
        html: '<div id="itemDetailPage" class="page"><div class="detailPageContent"><div class="itemExternalLinks"></div></div></div>',
        apiClient: { getCurrentUserId: () => 'user1', ajax: async () => ({}) },
        JE: {
            currentSettings: settings,
            pluginConfig: { DoesTheDogDieEnabled: true },
            t: key => key,
            saveUserSettings: (file, value) => saved.push([file, value.contentWarningsExpanded]),
            helpers: {
                onViewPage: handler => { onView = handler; return () => {}; },
                getItemCached: async () => ({ Type: 'Movie', ProviderIds: { Tmdb: '42' } }),
            },
        },
    });
    t.after(() => h.close());
    h.load('core/ui-kit.js');
    h.JE.core.api = { plugin: async () => ({ Found: true, ItemId: 7, Topics: [{ Id: 1, Name: 'a dog dies', Yes: 9, No: 1 }] }) };
    h.load('others/doesthedogdie.js');
    h.JE.initializeDoesTheDogDieScript();
    onView(null, h.document.getElementById('itemDetailPage'), h.window.location.hash);
    await new Promise(resolve => setTimeout(resolve, 300)); // the handler waits 150 ms for the page
    const section = h.document.querySelector('.je-ddd-section');
    assert.ok(section, 'section rendered');
    return { section, saved };
}

test('content warnings start closed and opening them is remembered', async t => {
    const { section, saved } = await visit(t, {});
    assert.equal(section.open, false);
    section.open = true;
    await tick();
    assert.deepEqual(saved, [['settings.json', true]]);
    section.open = false;
    await tick();
    assert.deepEqual(saved.at(-1), ['settings.json', false]);
});

test('content warnings left open start open, without saving again', async t => {
    const { section, saved } = await visit(t, { contentWarningsExpanded: true });
    await tick();
    assert.equal(section.open, true);
    assert.deepEqual(saved, []);
});

// The rewrite saves per-user choices only for the account that made them (see the reviews section's own test).
test('content warnings opened after another account signs in are not saved into its settings', async t => {
    const { section, saved } = await visit(t, {});
    section.ownerDocument.defaultView.ApiClient.getCurrentUserId = () => 'user2';
    section.open = true;
    await tick();
    assert.deepEqual(saved, []);
});

test('the trigger list opens from the keyboard, without opening or closing the section', async t => {
    const { section } = await visit(t, {});
    const gear = section.querySelector('.je-ddd-gear'), { KeyboardEvent } = section.ownerDocument.defaultView;
    assert.equal(gear.tabIndex, 0);
    assert.equal(gear.getAttribute('aria-label'), 'ddd_choose_triggers');
    for (const key of ['Enter', ' ']) {
        const press = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        gear.dispatchEvent(press);
        assert.equal(press.defaultPrevented, true, key);
    }
    assert.equal(section.open, false);
});
