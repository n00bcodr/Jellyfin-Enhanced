import test from 'node:test';
import assert from 'node:assert/strict';
import { bootLoader, defines, TAB_MODULES } from '../helpers/loader-harness.mjs';
import { bootstrapFixture, USER_A, USER_B } from '../contracts/fixtures.mjs';
import { browserDatabase, pagesStore } from '../helpers/browser-database.mjs';

// What JE's pages showed last, kept between two page loads: the loader deletes it once it is over (client/src/bootstrap/loader/
// kept-note.ts), the first page brings the rest (client/src/core/kept-pages.ts). It is there as a page is drawn, only for the
// same user under the same rules, and gone from the browser otherwise.

const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const wait = ms => new Promise(resolve => { setTimeout(resolve, ms); });
const MANIFEST = [...TAB_MODULES, 'page.js'], GROUPS = [{ id: 'requests-page', modules: ['page.js'] }];
const PAGES = 'JE_pages', HOME = 'http://jellyfin.test/web/index.html#!/home', PAGE = 'http://jellyfin.test/web/index.html#/downloads', HOUR = 3_600_000;

/** One browser, with what it stores. `visit` is a page load in it; what the server says is `server`. */
function browser() {
  const database = browserDatabase(), storage = {};
  const server = { kept: 'settings-1', count: 0 };
  return {
    database, storage, server,
    rows: () => database.rows(PAGES, 'answers'),
    async visit(t, { url = PAGE, user = 'user-a', stored, html } = {}) {
      let say, page;
      const ids = { 'user-a': USER_A, 'user-b': USER_B }, seen = [];
      const store = () => { if (!page.window.store) page.window.eval(pagesStore()); return page.window.store; }, live = () => page.plugin.live;
      const stamp = () => `1.2.3-build123,start.${server.count},start.${server.count + (server.hidden ?? 0)}`;
      const answer = () => {
        const who = page?.user ?? user;
        return bootstrapFixture({
          UserId: ids[who], PublicConfig: { DownloadsPageEnabled: true, DownloadsUsePluginPages: !!server.pluginPages }, HasPluginPages: !!server.pluginPages, UserSettings: { Settings: {} },
          Live: { Stamp: stamp(), Answers: 'start.0.rights', Kept: server.kept && `${who} ${server.kept}` },
          ComponentScripts: MANIFEST, ComponentGroups: GROUPS.map(group => ({ after: [], ...group }))
        });
      };
      page = bootLoader(t, {
        manifest: MANIFEST, groups: GROUPS, real: TAB_MODULES, url, storage, stored, html,
        modules: { 'page.js': (JE, boot) => {
          store().keptPages(JE.live);
          defines('initializeDownloadsPage')(JE, boot);
          const start = JE.initializeDownloadsPage;
          JE.initializeDownloadsPage = () => { start(); if (url === PAGE) seen.push(store().keptPages(JE.live).last('requests list')?.value ?? null); };
        } },
        ajax: path => { if (path.endsWith('/bootstrap')) return answer(); if (stored) return {}; throw new Error(path); },
        early: () => { throw new Error('the server is not there yet'); },
        apiClient: { _sdk: {}, subscribe(types, callback) { say = callback; return () => {}; } },
        beforeLoader: window => { database.into(window); if (server.full) window.Storage.prototype.setItem = () => { throw new Error('no room'); }; }
      });
      if (user !== 'user-a') page.setUser(user);
      if (!stored) await page.booted();
      await wait(1000);
      const last = (question = 'requests list', within = undefined) => plain(store().keptPages(live()).last(question, within)?.value);
      return Object.defineProperties(page, Object.getOwnPropertyDescriptors({
        /** What the page found kept as it was drawn. */
        get seen() { return plain(seen); },
        last,
        /** The page asks the server; what is called with the answer. */
        asks: (question = 'requests list') => store().keptPages(live()).asks(question),
        async show(value, question = 'requests list') { store().keptPages(live()).asks(question)(value); await wait(1000); },
        /** Whether what the server said then may stay on the screen when it cannot be read again. */
        holds: at => at >= live().kept.since,
        doubt() { store().doubtKept(live()); },
        /** What the user did somewhere, whether a page is there or not. */
        async acts(beginning) { store().forgetKept(live(), beginning); await wait(1000); },
        async saved(change) { Object.assign(server, change); server.count++; say({ Data: { JeLive: answer().Live.Stamp } }); await wait(2500); },
        /** The user hides a title here: a save of this page, which the page shows already (`JE.live.saved`). */
        hides() { server.hidden = (server.hidden ?? 0) + 1; live().saved({ document: 'hiddenContent', written: { items: { film: { itemId: 'film' } }, settings: {} }, stamp: stamp(), onlyHides: true }); },
        leave() { for (const key of Object.keys(storage)) delete storage[key]; for (let i = 0; i < page.window.localStorage.length; i++) { const key = page.window.localStorage.key(i); storage[key] = page.window.localStorage.getItem(key); } }
      }));
    }
  };
}
/** A browser in which user A has seen the page. */
async function visited(t) {
  const b = browser(), page = await b.visit(t);
  assert.deepEqual(page.seen, [null]);
  await page.show({ requests: ['Film'] });
  page.leave();
  return b;
}

/** Jellyfin shows one of its own pages. */
function shows(page, html) {
  page.document.body.insertAdjacentHTML('beforeend', html);
  page.document.body.lastElementChild.dispatchEvent(new page.window.Event('viewshow', { bubbles: true }));
}

test('the next page load has what the page showed as it is drawn', async t => {
  const b = await visited(t);
  assert.equal(b.rows().length, 1);
  assert.deepEqual((await b.visit(t)).seen, [{ requests: ['Film'] }]);
});

test('a busy device takes its time to read: the page is drawn with it all the same', async t => {
  const b = await visited(t);
  b.database.slow = 600;
  assert.deepEqual((await b.visit(t)).seen, [{ requests: ['Film'] }]);
});

test('a page whose code is in every page load (Plugin Pages) finds it when it is opened later', async t => {
  const b = await visited(t);
  b.server.pluginPages = true;
  assert.deepEqual((await b.visit(t, { url: HOME })).last(), { requests: ['Film'] });
});

for (const [what, kept] of [['what decides what the user may see is another', 'settings-2'], ['the server cannot tell', '']]) {
  test(`it is gone from the browser, also when no page is opened: ${what}`, async t => {
    const b = await visited(t);
    b.server.kept = kept;
    const page = await b.visit(t, { url: HOME });
    assert.deepEqual([b.rows(), page.window.localStorage.getItem(PAGES), page.last()], [[], null, undefined]);
  });
}

test('another user of the browser never gets it, and it goes as they arrive', async t => {
  const b = await visited(t), page = await b.visit(t, { user: 'user-b' });
  assert.deepEqual([page.seen, b.rows()], [[null], []]);
});

test('it goes with the user who signs out, and an answer that was under way is not kept', async t => {
  const b = await visited(t), page = await b.visit(t), late = page.asks();
  page.switchUser(null);
  late({ requests: ['Late'] });
  await wait(1000);
  assert.deepEqual([b.rows(), page.window.localStorage.getItem(PAGES), page.last()], [[], null, undefined]);
  page.switchUser('user-b');
  await wait(1000);
  assert.equal(page.last(), undefined);
  await page.show({ requests: ['B'] });
  assert.deepEqual(b.rows().map(row => row.text), ['{"requests":["B"]}']);
});

test('a page that is open follows: a saved setting empties it, a title the user guards does so before the server has said anything', async t => {
  const b = await visited(t), page = await b.visit(t), before = page.window.Date.now();
  page.doubt();
  assert.deepEqual([page.last(), page.holds(before)], [undefined, false]);
  await page.saved({});
  assert.equal(page.holds(before), false, 'what stood there before is not trusted any more');
  page.last(); await wait(1000);
  assert.deepEqual(page.last(), { requests: ['Film'] }, 'the server says that everything is as before');
  const late = page.asks();
  await page.saved({ kept: 'settings-2' });
  late({ requests: ['Under the old settings'] });
  await wait(1000);
  assert.deepEqual([page.last(), b.rows()], [undefined, []]);
  assert.deepEqual([page.holds(before), page.holds(page.window.Date.now())], [false, true], 'what is on the screen from before does not outlast a failure');
  const then = page.window.Date.now();
  await page.saved({ kept: '' });
  assert.equal(page.holds(then), false, 'nor does it when the server cannot tell');
});

test('a title the user hides empties it in the press, though the server is not asked: what the page is told from then on is kept, until the server has the new list', async t => {
  const b = await visited(t), page = await b.visit(t), before = page.window.Date.now(), late = page.asks();
  assert.deepEqual(page.last(), { requests: ['Film'] });
  await wait(1);
  page.hides();
  assert.deepEqual([page.last(), page.holds(before)], [undefined, false]);
  late({ requests: ['Film'] });
  await wait(1000);
  assert.deepEqual(b.rows(), []);
  await page.show({ requests: ['Another'] });
  assert.deepEqual([page.last(), b.rows().length], [{ requests: ['Another'] }, 1]);
  page.leave();
  b.server.kept = 'settings-1 without the film';
  assert.deepEqual([(await b.visit(t)).seen, b.rows()], [[null], []]);
});

for (const [when, html] of [['as Jellyfin shows the page to sign in on', ''], ['at once when that page stood there before the loader came', '<div id="loginPage"></div>']]) {
  test(`a session that ended elsewhere: it goes ${when}`, async t => {
    const b = await visited(t), page = await b.visit(t, { stored: { AccessToken: null }, html });
    if (!html) shows(page, '<div id="loginPage"></div>');
    await wait(1000);
    assert.deepEqual([b.rows(), page.window.localStorage.getItem(PAGES)], [[], null]);
  });
}

test('while the server is slow or away nobody is signed in either, also with the page of an earlier sign-in hidden behind: the user who still is loses nothing', async t => {
  const b = await visited(t), page = await b.visit(t, { stored: {}, html: '<div id="loginPage" class="hide"></div>' });
  shows(page, '<div id="connectionErrorPage"></div>');
  await wait(5 * 60_000);
  page.document.dispatchEvent(new page.window.Event('visibilitychange'));
  await wait(1000);
  page.signIn();
  await page.booted();
  assert.deepEqual([page.seen, b.rows().length], [[{ requests: ['Film'] }], 1]);
});

test('a forgotten tab still shows the page to sign in on: whoever signed in in another tab loses nothing as they pass it', async t => {
  const b = await visited(t), forgotten = await b.visit(t, { stored: { AccessToken: null }, html: '<div id="loginPage"></div>' });
  const page = await b.visit(t);
  await page.show({ requests: ['Film'] });
  page.leave();
  forgotten.window.localStorage.setItem(PAGES, b.storage[PAGES]);
  forgotten.document.dispatchEvent(new forgotten.window.Event('visibilitychange'));
  await wait(5 * 60_000);
  assert.deepEqual([b.rows().length, forgotten.window.localStorage.getItem(PAGES)], [1, b.storage[PAGES]]);
});

test('it goes for all tabs when the user signs out in one: another puts nothing back', async t => {
  const b = await visited(t), page = await b.visit(t);
  page.window.localStorage.removeItem(PAGES);
  await page.show({ requests: ['Late'] });
  await wait(30_000);
  assert.deepEqual([b.rows().map(row => row.text), page.last()], [['{"requests":["Film"]}'], undefined], 'the other tab empties the store itself');
});

test('what has no note is nobody\'s: the next page deletes it instead of showing it', async t => {
  const b = await visited(t);
  delete b.storage[PAGES];
  assert.deepEqual([(await b.visit(t)).seen, b.rows()], [[null], []]);
});

test('without room to note whose it is, nothing is kept', async t => {
  const b = browser();
  b.server.full = true;
  const page = await b.visit(t);
  await page.show({ requests: ['Film'] });
  assert.deepEqual(b.rows(), []);
});

test('whoever never opened a page has no store opened, also on the next visit, after a saved setting and as they sign out', async t => {
  const b = browser();
  (await b.visit(t, { url: HOME })).leave();
  const page = await b.visit(t, { url: HOME });
  await page.saved({ kept: 'settings-2' });
  page.switchUser(null);
  await wait(60_000);
  assert.deepEqual([b.database.opened, page.window.localStorage.getItem(PAGES)], [0, null]);
});

test('a list that is read again and again is written once, then twice a minute at most, and not at all while it says the same', async t => {
  const b = browser(), page = await b.visit(t);
  for (let i = 0; i < 30; i++) await page.show({ requests: ['Film'] });
  assert.equal(b.database.writes, 1);
  for (let i = 0; i < 60; i++) await page.show({ progress: i });
  assert.ok(b.database.writes <= 4, `${b.database.writes} writes in a minute`);
});

test('it stays small: nothing big is kept, and the oldest goes first', async t => {
  const b = browser(), page = await b.visit(t);
  await page.show('x'.repeat(400_000), 'requests big');
  assert.equal(page.last('requests big'), undefined);
  for (let i = 0; i < 60; i++) await page.show('x'.repeat(100_000), `requests ${i}`);
  assert.equal(page.last('requests 0'), undefined);
  assert.ok(page.last('requests 59'));
  const size = b.rows().reduce((sum, row) => sum + row.text.length, 0);
  assert.ok(size <= 1_200_000 && b.rows().length <= 40, `${size} characters in ${b.rows().length} rows`);
});

test('it is not shown for longer than a day and a half, nor when the page says that this is too old', async t => {
  const b = await visited(t), page = await b.visit(t);
  assert.ok(page.last('requests list', 60_000));
  assert.equal(page.last('requests list', 500), undefined);
  b.rows()[0].at -= 37 * HOUR;
  assert.deepEqual((await b.visit(t)).seen, [null]);
  await wait(30_000);
  assert.deepEqual(b.rows(), [], 'and it is deleted');
});

test('the first start of JE a day and a half after the last page deletes it, whatever is opened then', async t => {
  const b = await visited(t), [whose, at] = b.storage[PAGES].split('\n');
  b.storage[PAGES] = `${whose}\n${at - 35 * HOUR}`;
  (await b.visit(t, { url: HOME })).leave();
  assert.equal(b.rows().length, 1);
  b.storage[PAGES] = `${whose}\n${at - 36 * HOUR}`;
  const page = await b.visit(t, { url: HOME });
  assert.deepEqual([b.rows(), page.window.localStorage.getItem(PAGES)], [[], null]);
});

test('what the user did takes a page\'s answers with it, and leaves those of other pages', async t => {
  const b = browser(), page = await b.visit(t);
  await page.show(1, 'requests all'); await page.show(2, 'calendar 2026-11');
  await page.acts('requests ');
  assert.deepEqual(b.rows().map(row => row.question), ['calendar 2026-11']);
  assert.equal(page.last('requests all'), undefined);
});

test('what they did before any page was there counts for the first that is opened, in this page load or the next', async t => {
  const b = browser(), first = await b.visit(t);
  await first.show(1, 'requests list'); await first.show(2, 'calendar 2026-11');
  first.leave();
  const home = await b.visit(t, { url: HOME });
  await home.acts('requests '); await home.acts('requests ');
  assert.equal(b.database.opened, 1, 'nothing is opened for it');
  home.leave();
  const page = await b.visit(t);
  assert.deepEqual([page.seen, page.last('calendar 2026-11')], [[null], 2]);
  assert.deepEqual(b.rows().map(row => row.question), ['calendar 2026-11']);
  assert.equal(page.window.localStorage.getItem(PAGES).split('\n').length, 2, 'what is done is no longer asked for');
  await page.show(3, 'requests list');
  page.leave();
  assert.equal((await b.visit(t)).last('requests list'), 3);
});

test('a browser that stores nothing, or has no store at all, opens pages as on a first visit', async t => {
  for (const without of [{ refuses: true }, { indexedDB: undefined }]) {
    const b = browser();
    Object.assign(b.database, without);
    const page = await b.visit(t);
    await page.show({ requests: ['Film'] });
    page.leave();
    assert.deepEqual((await b.visit(t)).seen, [null]);
    if ('indexedDB' in without) assert.deepEqual(b.storage[PAGES], undefined, 'and has no note, by which something would have to be deleted');
  }
});
