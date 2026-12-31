import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHarness, deferred, plain } from '../../helpers/harness.mjs';
import { liveFixture } from '../../helpers/live.mjs';
import { spoilerState as state } from '../../helpers/spoiler-state.mjs';

// What a press on Spoiler Guard shows before the server has answered: on counts at once, off only after its yes.

const ENTRIES = ['ids', 'state', 'image-refresh', 'snooze', 'dialog', 'identity', 'styles', 'settings-tab', 'seerr-toggle', 'detail-button', 'watched-refresh', 'index'];
const tick = async (times = 3) => { for (let i = 0; i < times; i++) await new Promise(resolve => setTimeout(resolve, 0)); };
const card = (id, type, more = '') => `<div class="card" id="${id}" data-type="${type}">${more}</div>`;

/**
 * The details page of `aa`. Each change waits in `sent` until the test answers it, and so does what Jellyfin asks for in `asked`;
 * `before` runs when the page is there and the guard's code is not.
 */
async function open(t, { stored = {}, type = 'Series', played = false, before } = {}) {
    const sent = [], toasts = [], reads = [], asked = [];
    const loader = liveFixture();
    let user = 'alice';
    class Answer { constructor(url, text) { Object.assign(this, { url, text, ok: text !== undefined }); } async json() { return this.text; } clone() { return new Answer(this.url, this.text); } }
    const h = createHarness({
        url: 'http://jellyfin.test/web/index.html#/details?id=aa',
        html: `<div id="itemDetailPage"><div class="nameContainer"><h1 class="itemName">Title</h1></div><button class="btnPlaystate" data-played="${played}"></button>
            <div class="detailButtons"><button class="btnMoreCommands"></button></div><p class="overview">Plot</p>${card('next', 'Episode')}${card('seen', 'Episode', '<div class="playedIndicator"></div>')}${card('cast', 'Person')}
            ${card('season', 'Season')}${card('watched', 'Season', '<div class="playedIndicator"></div>')}<div id="scenesContent"><button class="card chapterCard" id="chapter"></button></div><div id="guestCastContent">${card('guest', 'Person')}</div></div>`,
        apiClient: { getCurrentUserId: () => user, setAuthenticationInfo(_token, next) { user = next; }, serverAddress: () => 'http://jellyfin.test', getJSON: async url => (await h.window.fetch(url)).json() },
        globals: { Request, Response: Answer },
        fetch: (url, init) => { const answer = deferred(); asked.push({ url: String(url), init, ...answer, says: text => answer.resolve(new Answer(String(url), text)) }); return answer.promise; },
        JE: {
            pluginConfig: { SpoilerBlurEnabled: true, SpoilerStripTags: false }, live: loader.live, helpers: { getItemCached: async () => null }, t: key => key, icon: () => '', IconName: {}, toast: text => toasts.push(text),
            core: { api: { plugin(path, options) {
                if (!options?.method) { reads.push(path); return h.read?.() ?? Promise.resolve(state(stored)); }
                const answer = deferred();
                sent.push({ call: `${options.method} ${path}`, body: options.body && plain(options.body), madeFrom: options.headers?.['X-JE-Live'], ...answer });
                return answer.promise;
            }, manager: { clearCacheMatching() {} } }, ui: { injectCss() {} } }
        }
    });
    t.after(() => h.close());
    for (const entry of ['navigation', 'session', 'lifecycle']) h.load(`core/${entry}.js`);
    before?.(h);
    const early = asked.splice(0);
    for (const entry of ENTRIES) h.load(`enhanced/spoilerguard/${entry}.js`);
    await tick();
    const page = h.document.querySelector('#itemDetailPage'), covered = id => h.document.getElementById(id).getAttribute('data-je-guarding');
    h.JE.spoilerBlur.addSpoilerBlurButton('aa', page, type);
    await tick();
    const button = () => h.document.querySelector('.je-spoiler-blur-btn');
    asked.length = 0;
    return Object.assign(h, { page, sent, toasts, reads, asked, early, loader, covered, button, guard: h.JE.spoilerBlur, sg: h.JE.internals.spoilerGuard, pressed: () => button().getAttribute('aria-pressed') });
}

test('on: the button, the guard and the page answer in the press, and a refusal takes it back', async t => {
    const h = await open(t);
    h.button().click();
    assert.equal(h.pressed(), 'true', 'in the press');
    assert.equal(h.guard.isEnabledFor('aa'), true, 'for everybody who asks');
    assert.equal(h.covered('itemDetailPage'), 'overview seasons tagline ratings titles reviews', 'what the server will leave out; the administrator leaves the tags');
    assert.deepEqual(['next', 'seen', 'cast', 'season', 'watched', 'chapter', 'guest'].map(id => h.covered(id) !== null), [true, false, false, true, false, true, true], 'what was watched stays clear, and the regular cast');
    assert.equal(h.covered('chapter'), 'picture titles');
    assert.deepEqual(h.toasts, [], 'nothing is said before it is so');

    h.expectConsoleError(/toggle failed/);
    h.sent[0].reject(new Error('offline')); await tick();
    assert.equal(h.pressed(), 'false');
    assert.equal(h.guard.isEnabledFor('aa'), false);
    assert.equal(h.document.querySelector('[data-je-guarding]'), null);
    assert.deepEqual(h.toasts, ['spoiler_blur_error_toast']);

    h.button().click(); h.sent[1].resolve({}); await tick();
    assert.deepEqual(h.toasts.slice(1), ['spoiler_blur_enabled_toast']);
    assert.notEqual(h.covered('itemDetailPage'), null, 'until the page is drawn as the server answers now');
    h.page.querySelector('.nameContainer').innerHTML = '<h1>Title</h1>'; await tick();
    assert.equal(h.covered('itemDetailPage'), null);
    assert.notEqual(h.covered('next'), null, 'its lists come later, with cards of their own');
});

test('a list of before the press that is drawn while on is being saved is covered too; what is drawn with the new title is not', async t => {
    const h = await open(t), draw = html => { h.page.querySelector('#scenesContent').innerHTML = html; };
    h.button().click();
    draw(card('late', 'Episode')); await tick();
    assert.notEqual(h.covered('late'), null);
    h.sent[0].resolve({}); await tick();
    h.page.querySelector('.nameContainer').innerHTML = '<h1>Title</h1>'; draw('<button class="card chapterCard" id="new"></button>'); await tick();
    draw(card('newer', 'Episode') + h.document.getElementById('new').outerHTML); await tick();
    assert.deepEqual([h.covered('newer'), h.covered('new'), h.covered('itemDetailPage')], [null, null, null]);
});

const at = path => `http://jellyfin.test${path}`;
/** As Jellyfin's page does: whichever answer comes is drawn. */
const read = async (h, path, place) => { h.document.querySelector(place).innerHTML = await h.window.ApiClient.getJSON(at(path)); };
/** What is asked for again is marked at the end of its address when the guard's code was not there for the first request. */
const addresses = (h, from = 0) => h.asked.slice(from).map(({ url }) => url.replace(/[?&]jeGuard=\d+$/, ''));
const TITLE = '/Users/u/Items/aa', LISTS = ['/Shows/aa/Episodes?UserId=u', '/Users/u/Items?ParentId=aa', '/Items/aa/Similar', '/Videos/aa/AdditionalParts'];

for (const early of [false, true]) test(`a title or a list asked for before ${early ? 'the guard\'s code was there' : 'the press'} that comes after the save is not drawn, but asked for again`, async t => {
    const start = h => { void read(h, TITLE, '.nameContainer'); LISTS.forEach(path => void read(h, path, '#scenesContent')); };
    const h = await open(t, { before: early ? start : undefined });
    if (!early) start(h);
    const old = early ? h.early : h.asked.splice(0), { json } = h.window.Response.prototype;
    h.button().click(); h.sent[0].resolve({}); await tick();
    // The page is drawn again for the guard, and is uncovered with that answer.
    void read(h, TITLE, '.nameContainer');
    h.asked[0].says('<h1>As the guard has it</h1>'); await tick();
    assert.equal(h.covered('itemDetailPage'), null);

    old.forEach(({ says }) => says(`What is hidden now ${card('late', 'Episode')}`)); await tick();
    assert.doesNotMatch(h.page.textContent, /What is hidden now/);
    assert.deepEqual(addresses(h, 1), [TITLE, ...LISTS].map(at), 'each once more');
    h.asked.slice(1).forEach(({ says }) => says('Told anew')); await tick();
    assert.deepEqual(['.nameContainer', '#scenesContent'].map(place => h.page.querySelector(place).textContent), ['Told anew', 'Told anew']);
    assert.equal(h.asked.length, 6);
    assert.notEqual(h.window.Response.prototype.json, json);
    h.window.ApiClient.setAuthenticationInfo('test-token', 'bob');
    assert.equal(h.window.Response.prototype.json, json, 'a change of user ends the look at what is read');
});

test('no other answer is asked for twice', async t => {
    const h = await open(t), ask = (path, init) => h.window.fetch(at(path), init);
    const early = ask(TITLE);
    h.button().click(); h.asked[0].says('As it was');
    assert.equal(await (await early).json(), 'As it was', 'before the save the page is covered, and is drawn again after it');
    const others = [ask('/JellyfinEnhanced/items/Items/aa'), ask('/Items/aa/Images'), ask('/Items/aa/PlaybackInfo', { method: 'POST' }), ask('/System/Info')], refused = ask('/Shows/aa/Seasons');
    h.sent[0].resolve({}); await tick();
    const later = ask('/Shows/aa/Seasons');
    h.asked.slice(1).forEach(({ says }, index) => says(index === 4 ? undefined : 'Answer'));
    for (const answer of await Promise.all([...others, later])) assert.equal(await answer.json(), 'Answer');
    assert.equal((await refused).ok, false, 'an answer that says no holds nothing');
    assert.equal(h.asked.length, 7);
});

test('of what was asked for before the guard\'s code was there, only titles are asked for again, only from this server, and only while the page loads', async t => {
    const paths = ['/JellyfinEnhanced/items/Items/aa', '/Items/aa/PlaybackInfo', '/System/Info'].map(at).concat('http://another.test/Items/aa');
    const answers = [], h = await open(t, { before: h => paths.concat(at(TITLE)).forEach(url => answers.push(h.window.ApiClient.getJSON(url))) });
    const { json } = h.window.Response.prototype;
    h.button().click(); assert.equal(h.window.Response.prototype.json, json, 'nothing is looked at before the guard changes');
    h.sent[0].resolve({}); await tick();
    h.early.slice(0, 4).forEach(({ says }) => says('Answer'));
    assert.deepEqual([await Promise.all(answers.slice(0, 4)), h.asked.length], [Array(4).fill('Answer'), 0]);

    const late = await open(t, { before: h => answers.push(h.window.ApiClient.getJSON(at(TITLE))) }), { now } = late.window.performance;
    late.window.performance.now = () => now.call(late.window.performance) + 120_000;
    late.button().click(); late.sent[0].resolve({}); await tick();
    late.early[0].says('Answer'); assert.equal(await answers.at(-1), 'Answer');
    assert.equal(late.asked.length, 0);
});

const elsewhere = h => h.loader.change({ documents: ['spoilerGuard'], stored: { spoilerGuard: state({}) } });
for (const [what, off, early] of [
    ['the last guarded title was let through on another device', elsewhere, false],
    ['the last guarded title was let through on another device, and before the guard\'s code was there,', elsewhere, true],
    ['the guard was switched off for the whole server', h => { h.JE.pluginConfig.SpoilerBlurEnabled = false; h.loader.change({ config: ['SpoilerBlurEnabled'] }); }, false]
]) test(`an answer from before ${what} is asked for again`, async t => {
    const start = h => void read(h, TITLE, '.nameContainer'), h = await open(t, { stored: { Series: { aa: {} } }, before: early ? start : undefined });
    if (!early) start(h);
    const [old] = early ? h.early : h.asked.splice(0);
    off(h); await tick(); h.asked.length = 0;
    old.says('Something is hidden'); await tick();
    assert.deepEqual(addresses(h), [at(TITLE)]);
    h.asked[0].says('All of it'); await tick();
    assert.equal(h.page.querySelector('.nameContainer').textContent, 'All of it');
});

for (const [inside, itself, adds] of [[true, false], [true, true], [false, false], [false, true], [true, false, true]]) test(`with a script of somebody else around ${inside ? 'Jellyfin\'s' : 'the guard\'s'} fetch that reads ${itself ? 'each answer and hands on a copy' : 'a copy of each answer'}${adds ? ' and adds to each address' : ''}, an old answer is not drawn, and nothing is asked for without end`, async t => {
    const wrap = h => {
        const inner = h.window.fetch;
        let sent = 0;
        h.window.fetch = async (url, init) => { const answer = await inner.call(h.window, adds ? `${url}${String(url).includes('?') ? '&' : '?'}sent=${sent++}` : url, init), copy = answer.clone(); await (itself ? answer : copy).json(); return itself ? copy : answer; };
    };
    const h = await open(t, { before: h => { if (inside) wrap(h); void read(h, TITLE, '.nameContainer'); } });
    if (!inside) wrap(h);
    h.button().click(); h.sent[0].resolve({}); await tick();
    // The page is drawn anew for the guard, and the answer from before comes last.
    void read(h, TITLE, '.nameContainer');
    for (let i = 0; i < 30; i++) {
        if (i === 8) h.early[0].says('What is hidden now');
        h.asked[i < 8 ? i : i - 1]?.says('As the guard has it'); await tick();
        assert.doesNotMatch(h.page.textContent, /What is hidden now/);
    }
    assert.equal(h.page.querySelector('.nameContainer').textContent, 'As the guard has it');
    assert.ok(h.asked.length <= 5, `${h.asked.length} requests for a title that was asked for twice`);
});

test('each reading of an old answer asks once more for each change of the guard, and the address says which change that was', async t => {
    const answers = [], list = '/Shows/aa/Episodes?UserId=u';
    const h = await open(t, { before: h => {
        const { fetch } = h.window; // Somebody who gets hold of each answer before the guard's code does.
        h.window.fetch = async (...of) => { const answer = await fetch.apply(h.window, of); answers.push(answer); return answer; };
        [TITLE, list].forEach(path => void h.window.fetch(at(path)));
    } });
    h.button().click(); h.sent[0].resolve({}); await tick();
    assert.deepEqual(h.early.map(({ url }) => url), [at(TITLE), at(list)], 'what Jellyfin asks for is not marked');
    h.early.forEach(({ says }) => says('Old')); await tick();
    const asks = async (answer, text) => { const from = h.asked.length, read = answer.clone().json(); await tick(); h.asked.slice(from).forEach(({ says }) => says(text)); return [await read, ...h.asked.slice(from).map(({ url }) => url)]; };
    assert.deepEqual(await asks(answers[0], 'New'), ['New', `${at(TITLE)}?jeGuard=1`]);
    assert.deepEqual(await asks(answers[1], 'New'), ['New', `${at(list)}&jeGuard=1`]);
    assert.deepEqual(await asks(answers[0], 'New'), ['New', `${at(TITLE)}?jeGuard=1`], 'each reading, once');
    assert.deepEqual([await asks(answers[2], 'Newer'), await asks(answers[3], 'Newer')], [['New'], ['New']], 'what was asked for again is not old');
    h.sg.rulesChanged(); await tick();
    assert.deepEqual(await asks(answers[2], 'Newest'), ['Newest', `${at(TITLE)}?jeGuard=2`], 'until the guard changes again');
    assert.deepEqual(await asks(answers[3], 'Newest'), ['Newest', `${at(list)}&jeGuard=2`]);
    assert.deepEqual(await asks(answers.at(-1), 'More'), ['Newest']);
    const { Response } = h.window, marked = (path, text) => new Response(at(path), text);
    assert.deepEqual(await asks(marked(`${TITLE}?jeGuard=2&more=1`, 'Told'), 'More'), ['Told'], 'wherever the mark stands');
    assert.deepEqual(await asks(marked(`${TITLE}?jeGuard=1&more=1`, 'Told'), 'Newest'), ['Newest', `${at(TITLE)}?more=1&jeGuard=2`], 'and it is there once');
});

test('for a user who has gone nothing is asked for again, and nothing twice for one who comes and guards nothing', async t => {
    const h = await open(t), list = h.window.fetch(at('/Shows/aa/Episodes'));
    h.button().click(); h.sent[0].resolve({}); await tick();
    h.window.ApiClient.setAuthenticationInfo('test-token', 'bob');
    const theirs = h.window.fetch(at('/Shows/aa/Episodes'));
    h.loader.change({ user: true, stored: { spoilerGuard: state({}) } });
    h.asked.forEach(({ says }) => says('Answer'));
    await Promise.all([list, theirs]); assert.equal(h.asked.length, 2);
});

test('a film that was watched is not covered: the guard hides nothing of it', async t => {
    const h = await open(t, { type: 'Movie', played: true });
    h.button().click();
    assert.equal(h.pressed(), 'true'); assert.equal(h.covered('itemDetailPage'), null);
});

test('off: guarded until the server says yes, never locked, and pressing again keeps it on', async t => {
    const h = await open(t, { stored: { Series: { aa: {} }, PendingTmdb: { 'tv:1': {} } } });
    // The list is asked for again while a title is to come. A dead server does not hold the question back.
    h.read = () => new Promise(() => {});
    let answer; h.window.Dashboard = { confirm(_html, _title, callback) { answer = callback; } };
    h.button().click(); await Promise.resolve(); await Promise.resolve();
    assert.equal(typeof answer, 'function', 'the question is there');
    answer(true); await tick();
    assert.deepEqual(h.sent.map(change => change.call), ['DELETE /spoiler-blur/series/aa']);
    assert.equal(h.pressed(), 'true'); assert.equal(h.guard.isEnabledFor('aa'), true);
    assert.equal(h.button().getAttribute('aria-busy'), 'true'); assert.equal(h.button().disabled, false);

    h.button().click();
    assert.equal(h.button().getAttribute('aria-busy'), null, 'on again, without a question');
    h.sent[0].resolve({}); await tick();
    assert.deepEqual(h.sent.map(change => change.call), ['DELETE /spoiler-blur/series/aa', 'POST /spoiler-blur/series/aa'], 'one after the other');
    assert.equal(h.pressed(), 'true'); assert.equal(h.guard.isEnabledFor('aa'), true, 'not off in between');
    h.sent[1].resolve({}); await tick();
    assert.equal(h.pressed(), 'true'); assert.deepEqual(h.toasts, ['spoiler_blur_enabled_toast']);

    h.button().click(); await tick(); answer(true); await tick(); h.sent[2].resolve({}); await tick();
    assert.equal(h.pressed(), 'false'); assert.equal(h.guard.isEnabledFor('aa'), false);
});

test('on and off again within one save: nothing stays covered; a refused off leaves it covered until the page is drawn', async t => {
    for (const refused of [false, true]) {
        const h = await open(t);
        h.window.Dashboard = { confirm(_html, _title, callback) { callback(true); } };
        h.button().click(); h.button().click(); await tick();
        assert.deepEqual([h.sent.length, h.button().getAttribute('aria-busy')], [1, 'true']);
        h.sent[0].resolve({}); await tick();
        assert.notEqual(h.covered('itemDetailPage'), null, 'on until the server has said yes to off');
        if (refused) { h.expectConsoleError(/toggle failed/); h.sent[1].reject(new Error('offline')); } else h.sent[1].resolve({});
        await tick();
        assert.deepEqual([h.pressed(), h.covered('itemDetailPage') !== null, h.covered('next') !== null], refused ? ['true', true, true] : ['false', false, false]);
    }
});

// Jellyfin gives the next title a page of its own, or uses the one that is there.
for (const answer of ['a refused on', 'a saved on', 'a saved off']) for (const fresh of [false, true]) {
    test(`${answer} that comes when the next title is open${fresh ? ' on a page of its own' : ''} leaves the cover of that one, which goes with its own answer`, async t => {
        const h = await open(t);
        h.window.Dashboard = { confirm(_html, _title, callback) { callback(true); } };
        h.button().click();
        if (answer === 'a saved off') { h.sent[0].resolve({}); await tick(); h.button().click(); await tick(); }
        const first = h.sent.at(-1);
        let page = h.page;
        if (fresh) {
            h.window.history.pushState({}, '', '#/details?id=bb'); await tick();
            page = h.page.cloneNode(true);
            h.page.before(page);
        }
        const draw = name => { page.querySelector('.nameContainer').innerHTML = `<h1>${name}</h1>`; };
        h.JE.spoilerBlur.addSpoilerBlurButton('bb', page, 'Series'); await tick();
        assert.equal(h.pressed(), 'false');
        h.button().click(); await tick();
        const second = h.sent.at(-1); assert.match(second.call, /POST .*bb/);
        if (answer === 'a refused on') { h.expectConsoleError(/toggle failed/); first.reject(new Error('offline')); } else first.resolve({});
        await tick(); draw('As it was before the press'); await tick();
        assert.deepEqual([h.pressed(), page.hasAttribute('data-je-guarding')], ['true', true]);
        second.resolve({}); await tick(); draw('As the server answers now'); await tick();
        assert.deepEqual([h.pressed(), page.hasAttribute('data-je-guarding')], ['true', false]);
    });
}

test('a refusal that comes on the page of a title nobody has pressed on covers nothing there', async t => {
    const h = await open(t);
    h.button().click();
    h.window.history.pushState({}, '', '#/details?id=cc'); await tick();
    h.JE.spoilerBlur.addSpoilerBlurButton('cc', h.page, 'Series'); await tick();
    h.expectConsoleError(/toggle failed/); h.sent[0].reject(new Error('offline')); await tick();
    h.page.querySelector('#scenesContent').innerHTML = card('late', 'Episode'); await tick();
    assert.deepEqual([h.pressed(), h.covered('itemDetailPage'), h.covered('late')], ['false', null, null]);
});

test('five settings in a row: no box waits for another, two requests say it all, and a refusal takes all of them back', async t => {
    const h = await open(t), panel = h.document.createElement('div'); h.document.body.append(panel);
    const ctx = { presetBoxBackground: 'black', toggleAccentColor: 'white', help: panel, resetAutoCloseTimer() {} };
    panel.innerHTML = h.sg.buildSettingsHtml(ctx); h.sg.wireSettings(ctx); await tick();
    const boxes = ['HideRatings', 'HideCast', 'HideTaglines', 'HideChapterNames', 'HideReviews'].map(name => panel.querySelector(`[data-pref="${name}"]`));
    const press = box => { box.checked = !box.checked; box.dispatchEvent(new h.window.Event('change')); };
    boxes.forEach(press);
    assert.equal([...panel.querySelectorAll('input')].some(box => box.disabled), false);
    assert.equal(h.sg.getUserPrefs().HideRatings, undefined, 'what is to be shown again waits for the server');
    h.sent[0].resolve({}); await tick();
    assert.deepEqual(h.sent.map(change => Object.keys(change.body).length), [1, 5]);
    assert.equal(boxes.every(box => !box.checked), true);
    // Opened anew before the answer: what was chosen.
    panel.innerHTML = h.sg.buildSettingsHtml(ctx); h.sg.wireSettings(ctx); await tick();
    assert.equal(panel.querySelector('[data-pref="HideReviews"]').checked, false);
    h.expectConsoleError(/setUserPrefs failed/); h.expectConsoleError(/preference save failed/);
    h.sent[1].reject(new Error('offline')); await tick();
    assert.deepEqual(boxes.map(box => panel.querySelector(`#${box.id}`).checked), [false, true, true, true, true], 'what the server has');
    assert.deepEqual(h.toasts, ['spoiler_blur_error_toast']);
    // The first one was saved. Nothing of it is kept beside the server's list: taken back on another device, it is so here.
    h.sg.takeState(state({ Prefs: { HideCast: false } })); panel.innerHTML = h.sg.buildSettingsHtml(ctx); h.sg.wireSettings(ctx); await tick();
    assert.deepEqual(['HideRatings', 'HideCast'].map(name => panel.querySelector(`[data-pref="${name}"]`).checked), [true, false]);
});

test('a switch set in another tab or on another device in the moment one is set here is not lost', async t => {
    const h = await open(t, { stored: { Prefs: { HideRatings: false } } }), panel = h.document.createElement('div'); h.document.body.append(panel);
    const ctx = { presetBoxBackground: 'black', toggleAccentColor: 'white', help: panel, resetAutoCloseTimer() {} };
    panel.innerHTML = h.sg.buildSettingsHtml(ctx); h.sg.wireSettings(ctx); await tick();
    h.JE.live.stamp = () => 'b,c.0,u.0';
    const read = []; // The other one took the tags away and nothing else.
    h.window.ApiClient.ajax = async ({ type, url }) => { read.push(`${type} ${new URL(url).pathname}`); return { headers: new Headers({ 'X-JE-Live': 'b,c.0,u.1' }), json: async () => ({ HideRatings: false, HideTags: false }) }; };
    const box = panel.querySelector('[data-pref="HideRatings"]'); box.checked = true; box.dispatchEvent(new h.window.Event('change'));
    assert.equal(h.sent[0].madeFrom, 'b,c.0,u.0', 'the server is told what it was made from');
    h.sent[0].reject(Object.assign(new Error('HTTP 409'), { status: 409 })); await tick();
    assert.deepEqual(read, ['GET /JellyfinEnhanced/spoiler-blur/user-prefs']);
    assert.deepEqual(h.sent.slice(1).map(({ call, body, madeFrom }) => [call, body, madeFrom]), [['POST /spoiler-blur/user-prefs', { HideRatings: null, HideTags: false }, 'b,c.0,u.1']]);
    h.sent[1].resolve({ success: true, prefs: h.sent[1].body }); await tick();
    assert.deepEqual(plain(h.sg.getUserPrefs()), { HideRatings: null, HideTags: false });
    assert.equal(box.checked, true); assert.deepEqual(h.toasts, []);
});

test('in the Seerr window: on at once, with the texts covered, and off only after the yes', async t => {
    const h = await open(t), window = h.document.createElement('div');
    window.className = 'je-more-info-modal'; window.innerHTML = '<div class="modal-content"><p class="tagline">Tagline</p><div class="season-card"></div><div class="mount"></div></div>'; h.document.body.append(window);
    const content = window.querySelector('.modal-content'), mount = window.querySelector('.mount'), button = () => mount.querySelector('button');
    h.sg.appendSeerrToggle(mount, { id: 42 }, 'tv');
    button().click(); await Promise.resolve();
    assert.equal(button().getAttribute('aria-pressed'), 'true');
    assert.match(button().textContent, /spoiler_blur_pending_button_on/, 'it is not in the library: the guard waits for it');
    assert.match(content.getAttribute('data-je-guarding'), /overview.*tagline/);
    assert.match(content.querySelector('.season-card').getAttribute('data-je-guarding'), /picture.*titles/);
    h.sent[0].reject(new Error('offline')); await tick();
    assert.equal(button().getAttribute('aria-pressed'), 'false'); assert.equal(content.hasAttribute('data-je-guarding'), false);
    assert.deepEqual(h.toasts, ['spoiler_blur_pending_error_toast']);

    button().click(); h.sent[1].resolve({ promoted: 'pending' }); await tick();
    assert.equal(content.hasAttribute('data-je-guarding'), true, 'until the window is filled anew');
    h.window.Dashboard = { confirm(_html, _title, callback) { callback(true); } };
    button().click(); await tick();
    assert.equal(h.sent[2].call, 'DELETE /spoiler-blur/pending/tv/42');
    assert.equal(button().getAttribute('aria-pressed'), 'true'); assert.equal(button().getAttribute('aria-busy'), 'true'); assert.equal(button().disabled, false);
    h.sent[2].resolve({ removed: true, removedFrom: 'pending' }); await tick();
    assert.equal(button().getAttribute('aria-pressed'), 'false');

    // Filled again while 'on' is being saved, from an answer of before the press.
    button().click(); await Promise.resolve();
    window.innerHTML = '<div class="modal-content"><p class="tagline">Tagline</p><div class="mount"></div></div>';
    const again = window.querySelector('.modal-content'), at = again.querySelector('.mount');
    h.sg.appendSeerrToggle(at, { id: 42 }, 'tv');
    assert.equal(again.hasAttribute('data-je-guarding'), true, 'covered as before');
    h.sent[3].reject(new Error('offline')); await tick();
    assert.deepEqual([again.hasAttribute('data-je-guarding'), at.querySelector('button').getAttribute('aria-pressed')], [false, 'false'], 'and taken back in what is there now');
});

test('the cover reaches the parts of a page as jellyfin-web 12 names them, and nothing of a watched episode in a list', t => {
    const css = readFileSync(new URL('../../../../client/src/features/spoiler-guard/spoiler-guard.css', import.meta.url), 'utf8').replace(/\/\*.*?\*\//gs, '');
    const covers = [...css.matchAll(/([^{}]+)\{[^}]*filter: blur/g)].map(([, selectors]) => selectors.trim()).join(', ');
    const row = (id, guard) => `<div class="listItem" data-type="Episode" ${guard}><div class="listItemImage" id="${id}-image"></div><div class="listItemBody"><div class="listItemBodyText" id="${id}-title"></div>
        <div class="secondary listItem-overview listItemBodyText" id="${id}-overview"></div></div><div class="listItem-bottomoverview secondary" id="${id}-bottom"></div></div>`;
    const covered = parts => {
        const h = createHarness({ html: `<div data-je-guarding="${parts}"><p class="tagline" id="tagline"></p><p class="overview" id="overview"></p><div class="itemMiscInfo"><div class="starRatingContainer" id="stars"></div><div class="mediaInfoCriticRating" id="critics"></div></div><div class="je-mdblist-ratings-section" id="mdblist"></div><details class="tmdb-reviews-section" id="reviews"></details>
            <div class="itemTags" id="tags"></div><div class="card" data-type="Episode" data-je-guarding="picture ${parts}"><div class="cardImageContainer" id="card-image"></div><div class="cardText" id="card-title"></div></div>
            <div id="castContent"><div class="card"><div class="cardText cardText-first" id="actor"></div><div class="cardText cardText-secondary" id="role"></div></div></div><div class="person-name" id="player"></div><div class="person-character" id="character"></div>
            <div class="season-card" data-je-guarding="picture ${parts}"><div class="season-poster" id="season-poster"></div><div class="season-name" id="season-name"></div></div>
            ${row('new', `data-je-guarding="picture ${parts}"`)}${row('seen', '')}</div>` });
        t.after(() => h.close());
        return [...h.document.querySelectorAll('[id]')].filter(element => element.matches(covers)).map(element => element.id);
    };
    assert.deepEqual(covered('overview seasons tagline ratings tags titles reviews'), ['tagline', 'overview', 'stars', 'critics', 'mdblist', 'reviews', 'tags', 'card-image', 'card-title', 'role', 'character', 'season-poster', 'season-name', 'new-image', 'new-title', 'new-overview', 'new-bottom']);
    assert.deepEqual(covered('seasons'), ['card-image', 'season-poster', 'new-image', 'new-overview', 'new-bottom'], 'titles are allowed, descriptions are not');
});

test('OK held too long on the title page Spoiler Guard button changes it once; letting go or clicking works again at once', async t => {
    const h = await open(t);
    let asked = 0;
    h.window.Dashboard = { confirm(_html, _title, callback) { asked++; callback(true); } };
    const press = (repeat = false) => {
        const event = new h.window.KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true });
        h.button().dispatchEvent(event);
        if (!event.defaultPrevented) h.button().click();
        return event;
    };
    h.button().focus();
    press();
    assert.equal(press(true).defaultPrevented, true, 'held Enter does not ask to take it off');
    await tick();
    assert.deepEqual([h.sent.map(c => c.call), asked, h.pressed()], [['POST /spoiler-blur/series/aa'], 0, 'true']);
    h.sent[0].resolve({}); await tick();

    h.button().dispatchEvent(new h.window.KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
    press();
    assert.equal(press(true).defaultPrevented, true, 'held Enter on disable does not turn it back on');
    await tick();
    assert.deepEqual([h.sent.map(c => c.call), asked], [['POST /spoiler-blur/series/aa', 'DELETE /spoiler-blur/series/aa'], 1]);
    h.sent[1].resolve({}); await tick();
    assert.equal(h.pressed(), 'false');

    h.button().click();
    assert.equal(h.pressed(), 'true');
    h.button().click(); await tick();
    assert.equal(asked, 2);
});

test('OK held too long on a Spoiler Guard setting flips it once; letting go or clicking works again at once', async t => {
    const h = await open(t), panel = h.document.createElement('div'); h.document.body.append(panel);
    const ctx = { presetBoxBackground: 'black', toggleAccentColor: 'white', help: panel, resetAutoCloseTimer() {} };
    panel.innerHTML = h.sg.buildSettingsHtml(ctx); h.sg.wireSettings(ctx); await tick();
    const box = panel.querySelector('[data-pref="HideRatings"]');
    const press = (repeat = false) => {
        const event = new h.window.KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true });
        box.dispatchEvent(event);
        if (!event.defaultPrevented) box.click();
        return event;
    };
    box.focus();
    assert.equal(box.checked, true);
    press();
    assert.equal(press(true).defaultPrevented, true, 'held Enter does not flip the setting back');
    assert.equal(box.checked, false);
    box.dispatchEvent(new h.window.KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
    press();
    assert.equal(box.checked, true, 'a fresh press flips it back at once');
    assert.equal(press(true).defaultPrevented, true);
    box.click();
    assert.equal(box.checked, false);
});
