// What opening the configuration page and using a control on it costs, in requests, searches of the document and redraws.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bootGenerated, settle, sharePage } from '../../helpers/admin-config-page.mjs';
import { advance } from '../../helpers/runtime/clock.mjs';

const USER = '33333333333333333333333333333333';
const OTHER = '44444444444444444444444444444444';
const LIBRARY = '22222222222222222222222222222222';
const saved = {
    ShowFileSizes: false, JellyseerrImportBlockedUsers: USER, TrustedUsers: USER, SpoilerAutoEnableLibraryIds: LIBRARY,
    MaintenanceModeAffectedUsers: JSON.stringify([USER]),
};
const LISTS = /\/Users$|\/MaintenanceMode\/|\/Library\/VirtualFolders$/i;

/** A browser's IntersectionObserver, with `see(id)` for the administrator coming to a part of the page. */
function watchView(window) {
    const live = new Set();
    window.IntersectionObserver = class {
        constructor(callback) { this.callback = callback; this.targets = new Set(); }
        observe(element) { this.targets.add(element); live.add(this); }
        disconnect() { this.targets.clear(); live.delete(this); }
    };
    return id => {
        const element = window.document.getElementById(id);
        for (const observer of [...live]) for (const target of observer.targets) {
            if (target === element || target.contains(element)) observer.callback([{ target, isIntersecting: true }]);
        }
    };
}

/** The page over a server that has users and a library, and the lists it was asked for. */
async function open(t, options = {}) {
    const asked = [];
    let see;
    const h = bootGenerated({
        saved,
        ajax: ({ url }) => { asked.push(url); return /MaintenanceMode\/Users$/.test(url) ? [{ Id: USER, Username: 'Pat' }, { Id: OTHER, Username: 'Sam' }] : undefined; },
        getJSON: url => { asked.push(url); return [{ ItemId: LIBRARY, Name: 'Movies', CollectionType: 'movies' }]; },
        getUsers: () => { asked.push('http://jf.test/Users'); return [{ Id: USER, Name: 'Pat', Policy: {} }, { Id: OTHER, Name: 'Sam', Policy: {} }]; },
        prepare: window => { see = watchView(window); },
        ...options,
    });
    t.after(() => h.close());
    await h.ready();
    h.show();
    await settle(h.window, 60);
    const lists = () => asked.filter(url => LISTS.test(url)).map(url => new URL(url).pathname);
    return { h, lists, see: async id => { see(id); await settle(h.window); }, boxes: selector => [...h.document.querySelectorAll(selector)].map(box => box.checked) };
}

test('opening the page asks for no list of users or libraries; each comes with its card, once', async t => {
    const { h, lists, see, boxes } = await open(t);
    assert.deepEqual(lists(), []);
    await see('blockedUsersContainer');
    assert.deepEqual(lists(), ['/Users']);
    assert.deepEqual(boxes('.blockedUserCheckbox'), [true, false]);
    await see('je-mm-user-list');
    assert.deepEqual(lists().slice(1), ['/JellyfinEnhanced/MaintenanceMode/Users', '/JellyfinEnhanced/MaintenanceMode/Status']);
    assert.deepEqual(boxes('.je-mm-user-cb'), [true, false]);
    await see('spoilerAutoEnableLibraryList');
    await see('blockedUsersContainer');
    assert.deepEqual(lists().slice(3), ['/Library/VirtualFolders']);
    assert.equal(h.document.getElementById('blockedUsersCount').textContent, '(1 blocked)');
});

test('a list inside a closed group comes with the group: it is there when the group is opened', async t => {
    const { h, lists, see, boxes } = await open(t);
    const group = h.document.getElementById('blockedUsersDetails');
    assert.equal(group.open, false);
    await see('blockedUsersDetails');
    assert.deepEqual(lists(), ['/Users']);
    assert.deepEqual(boxes('.blockedUserCheckbox'), [true, false]);
    assert.equal(h.document.getElementById('blockedUsersCount').textContent, '(1 blocked)');
});

test('a save before a list was looked at keeps what is stored in it, and a later one stores the ticks', async t => {
    const { h, lists, see } = await open(t);
    h.document.getElementById('showFileSizes').click();
    await advance(700);
    assert.deepEqual(h.calls.patches.map(({ Changes }) => Changes), [{ ShowFileSizes: true }]);
    await see('trustedUsersContainer');
    assert.deepEqual(lists(), ['/JellyfinEnhanced/MaintenanceMode/Users'], "not Jellyfin's own list, which is slow with many users");
    h.document.querySelectorAll('.trustedUserCheckbox')[1].click();
    await advance(700);
    assert.deepEqual(h.calls.patches[1].Changes, { TrustedUsers: `${USER},${OTHER}` });
    assert.deepEqual([h.server.config.JellyseerrImportBlockedUsers, h.server.config.SpoilerAutoEnableLibraryIds, h.server.config.MaintenanceModeAffectedUsers],
        [saved.JellyseerrImportBlockedUsers, saved.SpoilerAutoEnableLibraryIds, saved.MaintenanceModeAffectedUsers]);
});

test('a page shown again waits for its lists to be looked at again, and draws only the newest', async t => {
    const { h, lists, see, boxes } = await open(t);
    h.server.config.JellyseerrImportBlockedUsers = OTHER;
    h.show();
    await settle(h.window, 60);
    assert.deepEqual(lists(), []);
    await see('blockedUsersContainer');
    assert.deepEqual(lists(), ['/Users'], 'the wait of the first showing has ended');
    assert.deepEqual(boxes('.blockedUserCheckbox'), [false, true]);
});

test('settings asked for while the page loads fill it, unless someone else is signed in by then or they do not come', async t => {
    const first = await open(t);
    assert.equal(first.h.calls.gets, 1);
    assert.equal(first.h.document.getElementById('trustedUsers').value, USER);

    const other = bootGenerated({ getConfig: async n => ({ TMDB_API_KEY: n === 1 ? "the last administrator's" : 'stored' }) });
    t.after(() => other.close());
    await other.ready();
    other.identity.userId = 'user-b';
    other.show();
    await settle(other.window, 60);
    assert.equal(other.document.getElementById('TMDB_API_KEY').value, 'stored');

    const failing = bootGenerated({ getConfig: async n => { if (n === 1) throw new Error('offline'); return { TMDB_API_KEY: 'stored' }; } });
    t.after(() => failing.close());
    await failing.ready();
    failing.show();
    await settle(failing.window, 60);
    assert.equal(failing.document.getElementById('TMDB_API_KEY').value, 'stored');
    assert.equal(failing.document.getElementById('je-probe-warning').style.display, 'none', 'one that failed is asked for again');
});

test('pictures are fetched when they come into view: most are on other tabs', async t => {
    const { h } = await open(t);
    const pictures = [...h.document.querySelectorAll('#JellyfinEnhancedForm img[src*="/cdn/"]')];
    assert.ok(pictures.length > 20);
    assert.deepEqual(pictures.filter(img => img.getAttribute('loading') !== 'lazy').map(img => img.src), []);
});

test('a search marks the word in the sections that come on screen, counts it in all of them, and marks the rest for the first jump', async t => {
    const { h, see } = await open(t);
    const { document, window } = h;
    window.Element.prototype.scrollIntoView = () => {};
    const form = document.getElementById('JellyfinEnhancedForm'), input = document.getElementById('settingsSearchInput'), count = document.getElementById('settingsSearchCount');
    const before = form.textContent;
    const type = async text => { input.value = text; input.dispatchEvent(new window.Event('input', { bubbles: true })); await advance(300); };
    const marks = (within = form) => [...within.querySelectorAll('.je-search-match')];
    await type('request');
    const total = Number(/^0 of (\d+)$/.exec(count.textContent)?.[1]);
    assert.ok(total > 20, count.textContent);
    assert.equal(marks().length, 0);
    const section = document.getElementById('autoMovieRequestEnabled').closest('fieldset');
    const other = [...form.querySelectorAll('fieldset:not(.je-search-hidden)')].find(card => card !== section && /request/i.test(card.textContent));
    await see('autoMovieRequestEnabled');
    assert.ok(marks(section).length > 0);
    assert.equal(marks(other).length, 0, 'nobody has come to it');
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    assert.equal(marks().length, total);
    assert.ok(marks()[0].classList.contains('je-search-match-active'), 'the first one on the page');
    assert.equal(count.textContent, `1 of ${total}`);
    await type('');
    assert.equal(marks().length, 0);
    assert.equal(form.textContent, before, 'the texts are whole again');
    await see('autoMovieRequestEnabled');
    assert.equal(marks().length, 0, 'a search that has ended marks nothing');
});

const shown = sharePage();

/** Counts the searches of the whole page while `act` runs. */
function searches(h, act) {
    const { Document, Element } = h.window;
    let count = 0;
    const originals = [Document, Element].map(owner => [owner.prototype, owner.prototype.querySelectorAll]);
    for (const [prototype, original] of originals) prototype.querySelectorAll = function (...args) {
        if (this === h.document || this.id === 'JellyfinEnhancedForm') count++;
        return original.apply(this, args);
    };
    try { act(); } finally { for (const [prototype, original] of originals) prototype.querySelectorAll = original; }
    return count;
}

test('typing in a setting does not search the page', async t => {
    const h = await shown(t);
    const field = h.document.getElementById('DEFAULT_PROVIDERS');
    field.focus();
    assert.equal(searches(h, () => { field.value = 'Net'; field.dispatchEvent(new h.window.Event('input', { bubbles: true })); }), 0);
});

test('a switch that changes nothing on the Overview leaves its cards in place, and one that does redraws them', async t => {
    const h = await shown(t);
    const cards = () => ['je-service-dashboard', 'je-optional-plugins', 'je-features-dashboard'].map(id => h.document.getElementById(id).firstElementChild);
    const before = cards();
    assert.ok(before.every(Boolean));
    h.document.getElementById('metadataIconsEnabled').click(); // looks at every dependency
    await advance(700);
    assert.deepEqual(cards().map((card, i) => card === before[i]), [true, true, true]);
    const feature = () => [...h.document.querySelectorAll('#je-features-dashboard .je-feature-row')].map(row => row.className).join();
    const states = feature();
    h.document.getElementById('jellyseerrEnabled').click();
    await advance(700);
    assert.notEqual(feature(), states);
    // What was put there since is not taken for the cards.
    const now = feature();
    h.document.getElementById('je-features-dashboard').textContent = 'Loading features…';
    h.document.getElementById('metadataIconsEnabled').click();
    await advance(700);
    assert.equal(feature(), now);
});

/** The layout of a browser that is `width` pixels wide: a placed card outdates it, and reading a height brings it up to date. */
function countLayouts(window, width) {
    const { CSSStyleDeclaration: Style, HTMLElement, Element } = window;
    const counted = { layouts: 0, placed: 0 };
    let outdated = false;
    for (const name of ['gridRow', 'gridColumn']) {
        const values = new WeakMap();
        Object.defineProperty(Style.prototype, name, {
            configurable: true, get() { return values.get(this) ?? ''; }, set(value) { values.set(this, value); outdated = true; if (value) counted.placed++; },
        });
    }
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => width });
    const read = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () {
        if (this.parentElement?.matches('.jellyfin-tab-content') && outdated) { outdated = false; counted.layouts++; }
        return read.call(this);
    };
    return counted;
}

test('a section of packed cards is laid out once however many cards it has, and one column is not packed at all', async t => {
    for (const { width, columns } of [{ width: 1400, columns: 2 }, { width: 400, columns: 1 }]) {
        let counted;
        const { h } = await open(t, { prepare: window => { watchView(window); counted = countLayouts(window, width); } });
        Object.assign(counted, { layouts: 0, placed: 0 });
        h.document.querySelector('.jellyfin-tab-button[data-tab="extras"]').click();
        await Promise.resolve();
        const section = h.document.getElementById('extras'), cards = section.querySelectorAll(':scope > fieldset');
        assert.ok(cards.length > 4 && section.classList.contains('active'));
        assert.equal(section.classList.contains('jea-masonry'), columns > 1);
        if (columns > 1) {
            assert.equal(counted.layouts, 1);
            assert.ok(['1', '2'].every(column => [...cards].some(card => card.style.gridColumn === column)), 'both columns are used');
        } else assert.deepEqual(counted, { layouts: 0, placed: 0 });
    }
});
