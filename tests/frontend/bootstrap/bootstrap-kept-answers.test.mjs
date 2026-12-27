import test from 'node:test';
import assert from 'node:assert/strict';
import { bootLoader, TAB_MODULES } from '../helpers/loader-harness.mjs';
import { bootstrapFixture, contractValue, USER_A } from '../contracts/fixtures.mjs';
import { detailsViewIn, filmListIn, queryClientIn, rowIn } from '../helpers/jellyfin-pages.mjs';
import { withoutIs } from '../helpers/old-selectors.mjs';

// What jellyfin-web keeps of the server's answers (client/src/bootstrap/loader/kept-answers.ts, open-pages.ts): a title that
// was just hidden or guarded is not shown again from there, one that was let through comes back at once, and nothing else is
// asked for again.

/** jsdom has none. */
class MessageChannel {
  port1 = {};
  port2 = { postMessage: data => { setTimeout(() => this.port1.onmessage({ data }), 0); } };
}
const wait = ms => new Promise(resolve => { setTimeout(resolve, ms); });
const FILM = { Id: 'film', Type: 'Movie', Name: 'Film', ImageTags: { Primary: 'p1' } }, OTHER = { Id: 'other', Type: 'Movie', Name: 'Other', ImageTags: { Primary: 'p2' } };
const LIBRARY = ['User', USER_A, 'Items', 'library'], LATEST = ['User', USER_A, 'latest'], VIEWS = ['User', USER_A, 'Views'], SYSTEM = ['SystemInfo'];
const hidden = (...ids) => contractValue('UserHiddenContent', { Settings: { Enabled: true, FilterLibrary: true }, Items: Object.fromEntries(ids.map(id => [id, { ItemId: id, HideScope: 'global' }])) });
const guarded = (...ids) => contractValue('UserSpoilerBlur', { Series: Object.fromEntries(ids.map(id => [id, {}])) });

/** A page of JE over jellyfin-web's kept answers. `server` is what the plugin's bootstrap and Jellyfin say now. */
async function open(t, { server = {}, prepare, rules, late, ...place } = {}) {
  Object.assign(server, { titles: [FILM, OTHER], hidden: hidden(), guard: guarded(), config: {}, settings: 0, account: 0, start: 'start', count: 0, ...server });
  const answer = () => bootstrapFixture({
    PublicConfig: { HiddenContentEnabled: true, ...server.config }, UserSettings: { Settings: { ...server.own }, HiddenContent: server.hidden }, Prefetched: { SpoilerBlurSeries: server.guard },
    Live: { Stamp: `1.2.3-build123,${server.start}.${server.count},${server.start}.${server.count}`, Answers: `${server.start}.${server.settings}.${server.account}` }, ComponentScripts: TAB_MODULES
  });
  let say;
  const page = bootLoader(t, {
    ...place, manifest: TAB_MODULES, real: TAB_MODULES, ajax: async path => { if (path.endsWith('/bootstrap')) { await late?.(() => web, () => page.document); return answer(); } throw new Error(path); },
    apiClient: { _sdk: {}, subscribe(types, callback) { say = callback; return () => {}; } }
  });
  const answers = key => (key === VIEWS || key.at(-1) === 'Views' ? { Items: [{ Id: 'lib', Type: 'CollectionFolder', Name: 'Films' }] } : key[0] === 'SystemInfo' ? { Version: '12' } : { Items: server.titles, TotalRecordCount: server.titles.length });
  // What is asked for while `server.held` is there comes when that is through, as the server had it when it was asked.
  const web = queryClientIn(page.document, key => { const now = answers(key); return server.held ? server.held.then(() => now) : now; });
  if (rules !== undefined) web.client.setQueryData(['User', USER_A, 'JellyfinEnhanced', 'rules'], rules);
  prepare?.(web, page);
  await page.booted();
  await wait(1000);
  return Object.assign(page, {
    server, web, answer,
    /** Something was saved: the page hears of it and takes it over. */
    async saved(change) { Object.assign(server, change); server.count++; say({ Data: { JeLive: answer().Live.Stamp } }); await wait(2500); }
  });
}
const keepAll = web => { web.add(LIBRARY, { data: { Items: [FILM, OTHER] } }); web.add(LATEST, { data: [FILM] }); web.add(VIEWS, { data: { Items: [{ Id: 'lib', Type: 'CollectionFolder' }] } }); web.add(SYSTEM, { data: { Version: '12' } }); };

for (const [what, change] of [
  ['a title is hidden', { hidden: hidden('film') }], ['a series is guarded', { guard: guarded('show') }],
  ['this account may see less', { account: 1 }]
]) test(`${what}: kept answers with titles are gone at once, everything else stays`, async t => {
  const page = await open(t, { prepare: keepAll });
  assert.deepEqual(page.web.kept(), ['library', 'latest', 'Views', 'SystemInfo'], 'nothing is hidden or guarded: a page start leaves everything');
  await page.saved(change);
  assert.deepEqual(page.web.kept(), ['Views', 'SystemInfo']);
  assert.deepEqual(page.web.requests, [], 'what nobody looks at is not asked for');
});

test('a list on the page keeps its cards until the new answer is there, and lets a title back in at once', async t => {
  const page = await open(t, { server: { hidden: hidden('film') }, prepare: web => web.add(LIBRARY, { data: { Items: [OTHER] }, active: true }) });
  page.web.requests.length = 0;
  await page.saved({ hidden: hidden() });
  assert.deepEqual(page.web.requests, [LIBRARY]);
  assert.deepEqual(page.web.data(LIBRARY).Items, [FILM, OTHER]);
});

test('a setting of the guard concerns those who have something guarded, and nobody else', async t => {
  for (const [guard, asked] of [[guarded(), 0], [guarded('show'), 1]]) {
    const page = await open(t, { server: { guard } });
    page.web.add(LIBRARY, { data: { Items: [FILM] }, active: true });
    await page.saved({ config: { SpoilerStripOverview: true } });
    assert.equal(page.web.requests.length, asked, 'one every page is told');
    await page.saved({ settings: 1 });
    assert.equal(page.web.requests.length, asked * 2, 'one only the server knows');
    await page.saved({ config: { SpoilerStripOverview: true, ShowAwards: true } });
    assert.equal(page.web.requests.length, asked * 2, 'any other setting');
  }
});

test('a title removed from a row of Home follows the switch for removing, for those who removed one', async t => {
  for (const [list, asked] of [[hidden(), 0], [hidden('film'), 1]]) {
    const page = await open(t, { server: { hidden: list, config: { HiddenContentEnabled: false, RemoveContinueWatchingEnabled: true } } });
    page.web.add(LATEST, { data: [FILM], active: true });
    await page.saved({ config: { HiddenContentEnabled: false, RemoveContinueWatchingEnabled: false } });
    assert.equal(page.web.requests.length, asked);
    await page.saved({ own: { RemoveContinueWatchingEnabled: true } });
    assert.equal(page.web.requests.length, asked * 2, 'the switch in the settings of a user counts as much');
  }
});

test('an answer that was under way since before the change is asked for again', async t => {
  const page = await open(t);
  let arrive;
  const held = new Promise(resolve => { arrive = resolve; });
  const query = page.web.add(LIBRARY, { active: true });
  Object.assign(query.state, { fetchStatus: 'fetching' });
  query.promise = held;
  await page.saved({ hidden: hidden('film'), titles: [OTHER] });
  assert.deepEqual(page.web.requests, []);
  Object.assign(query.state, { data: { Items: [FILM, OTHER] }, fetchStatus: 'idle' });
  arrive();
  await wait(100);
  assert.deepEqual(page.web.data(LIBRARY).Items, [OTHER]);
});

test('a browser that was closed meanwhile starts without the old answers, and with them when nothing changed', async t => {
  const first = await open(t, { server: { guard: guarded('show') } });
  const rules = first.web.client.getQueryData(['User', USER_A, 'JellyfinEnhanced', 'rules']);
  const same = await open(t, { server: { guard: guarded('show') }, rules, prepare: keepAll });
  assert.deepEqual(same.web.kept(), ['library', 'latest', 'Views', 'SystemInfo']);
  for (const guard of [guarded('show', 'more'), guarded()]) {
    const page = await open(t, { server: { guard }, rules, prepare: keepAll });
    assert.deepEqual(page.web.kept(), ['Views', 'SystemInfo']);
  }
});

test('while the server has not answered yet, Jellyfin asks again for what was kept by somebody who had something hidden or guarded', async t => {
  for (const [server, kept] of [[{ hidden: hidden('film') }, ['Views', 'SystemInfo']], [{ guard: guarded('show') }, ['Views', 'SystemInfo']], [{}, ['library', 'latest', 'Views', 'SystemInfo']]]) {
    const first = await open(t, { server: { ...server } });
    const rules = first.web.client.getQueryData(['User', USER_A, 'JellyfinEnhanced', 'rules']);
    let meanwhile;
    await open(t, { server: { ...server }, rules, prepare: keepAll, late: async web => { await wait(300); meanwhile = web().kept(); } });
    assert.deepEqual(meanwhile, kept);
    // Home puts up its rows and fills them in the next task. Until they stand there the answer can still come in time.
    const home = [];
    await open(t, { server: { ...server }, rules, prepare: keepAll, url: 'http://jellyfin.test/web/index.html#/home', html: '<main></main>', MessageChannel, late: async (web, document) => {
      await wait(300);
      home.push(web().kept().length);
      document().querySelector('main').innerHTML = '<div class="verticalSection"><div class="itemsContainer"></div></div>';
      for (let i = 0; i < 5; i++) await null;
      home.push(web().kept().length);
    } });
    assert.deepEqual(home, [4, kept.length]);
  }
});

test('a row of Home that is being asked for anew when JE comes is not taken from Jellyfin, which would leave it empty', async t => {
  const first = await open(t, { server: { hidden: hidden('film') } });
  const rules = first.web.client.getQueryData(['User', USER_A, 'JellyfinEnhanced', 'rules']);
  let meanwhile;
  // JE's script came after Home had put up its rows: the kept answer is older than a minute, and its row waits for the new one.
  await open(t, { server: { hidden: hidden('film') }, rules, prepare: web => { keepAll(web); web.add(['User', USER_A, 'NextUp'], { data: { Items: [FILM] } }).state.fetchStatus = 'fetching'; },
    url: 'http://jellyfin.test/web/index.html#/home', html: '<main><div class="verticalSection"><div class="itemsContainer"></div></div></main>', MessageChannel, late: async web => { await wait(300); meanwhile = web().kept(); } });
  assert.deepEqual(meanwhile, ['Views', 'SystemInfo', 'NextUp']);
});

/** Hidden on this page, which saves it itself. */
const here = (...ids) => page => { Object.assign(page.server, { titles: [OTHER], hidden: hidden('first', ...ids) }); return savesItself(page, mine('first', ...ids), true); };
for (const [what, changes, { before = false, away = false } = {}] of [
  ['since the last visit', [], { before: true }],
  ['on another device', [page => page.saved({ hidden: hidden('first', 'film'), titles: [OTHER] })]],
  ['here', [here('film')]],
  ['here, and then a second one,', [here('film'), here('film', 'second')]],
  ['since the last visit, and then a second one here,', [here('film', 'second')], { before: true }],
  ['here, and then a second one, both on the Favorites tab of Home,', [here('film'), here('film', 'second')], { away: true }]
]) test(`a title was hidden ${what} while Jellyfin renews a row of Home: the row shows the server's new answer, and does not stay empty`, async t => {
  const NEXT_UP = ['User', USER_A, 'NextUp'], server = { hidden: hidden('first') }, seen = new Set();
  const rules = (await open(t, { server: { ...server } })).web.client.getQueryData(['User', USER_A, 'JellyfinEnhanced', 'rules']);
  if (before) Object.assign(server, { titles: [OTHER], hidden: hidden('first', 'film') });
  let row, arrive;
  server.held = new Promise(resolve => { arrive = resolve; });
  const page = await open(t, { server, rules, prepare: (web, { document, window }) => {
    web.add(NEXT_UP, { data: { Items: [FILM, OTHER] } });
    row = rowIn(document.body, () => web.renew(NEXT_UP));
    new window.MutationObserver(() => seen.add(row.textContent)).observe(row, { childList: true });
    row.refreshItems().catch(() => undefined);
  } });
  if (away) row.paused = true;
  for (const change of changes) await change(page);
  arrive();
  await wait(1000);
  if (away) await row.resume();
  assert.equal(row.textContent, 'Other');
  assert.deepEqual([...seen], ['Other'], 'the title that was hidden was never in it');
  assert.deepEqual(page.web.data(NEXT_UP)?.Items, [OTHER], 'and that is what is kept');
});

test('a server that started again costs the kept answers of those only who have something hidden or guarded', async t => {
  for (const [guard, kept] of [[guarded(), 4], [guarded('show'), 2]]) {
    const first = await open(t, { server: { guard } });
    const rules = first.web.client.getQueryData(['User', USER_A, 'JellyfinEnhanced', 'rules']);
    const page = await open(t, { server: { guard, start: 'again' }, rules, prepare: keepAll });
    assert.equal(page.web.kept().length, kept);
  }
  const less = await open(t, { server: { account: 1 }, rules: 'start|0|', prepare: keepAll });
  assert.deepEqual(less.web.kept(), ['Views', 'SystemInfo'], 'an account that may see less by now');
});

test('an account that may see less since before the server started again loses its kept answers, at a page start and on an open page', async t => {
  const first = await open(t, { server: { account: 'all' } });
  const rules = first.web.client.getQueryData(['User', USER_A, 'JellyfinEnhanced', 'rules']);
  // The browser was closed; a library was taken from the account; the server started again.
  const page = await open(t, { server: { start: 'again', account: 'less' }, rules, prepare: keepAll });
  assert.deepEqual(page.web.kept(), ['Views', 'SystemInfo']);
  // A page that slept through both.
  const slept = await open(t, { server: { account: 'all' }, prepare: keepAll });
  await slept.saved({ start: 'again', account: 'less' });
  assert.deepEqual(slept.web.kept(), ['Views', 'SystemInfo']);
  const same = await open(t, { server: { account: 'all' }, prepare: keepAll });
  await same.saved({ start: 'again' });
  assert.equal(same.web.kept().length, 4, 'a restart alone costs nothing');
});

test('answers that Jellyfin reads from its store only after the page has its configuration are dropped too', async t => {
  const page = await open(t, { server: { guard: guarded('show') } });
  page.web.add(LIBRARY, { data: { Items: [FILM] }, at: Date.now() - 3_600_000 });
  await wait(100);
  assert.deepEqual(page.web.kept(), []);
});

test('however many answers come late from the store, a row that is being renewed is asked for again once', async t => {
  const NEXT_UP = ['User', USER_A, 'NextUp'], old = Date.now() - 3_600_000, server = { guard: guarded('show') };
  const page = await open(t, { server });
  let arrive;
  server.held = new Promise(resolve => { arrive = resolve; });
  page.web.add(NEXT_UP, { data: { Items: [FILM] } });
  const row = rowIn(page.document.body, () => page.web.renew(NEXT_UP)), drawn = row.refreshItems();
  for (const name of ['library', 'latest', 'resume', 'suggestions']) page.web.add(['User', USER_A, name], { data: { Items: [FILM] }, at: old });
  await wait(100);
  arrive();
  await drawn;
  assert.deepEqual([page.web.kept(), page.web.requests], [['NextUp'], [NEXT_UP, NEXT_UP]]);
  assert.equal(row.textContent, 'FilmOther');
});

test('a row of Home is drawn again only when that changes it, also while Home is not shown', async t => {
  const page = await open(t), { document } = page;
  const answers = { shown: [FILM, OTHER], other: [OTHER], away: [FILM] };
  const make = (name, options) => rowIn(document.body, async () => ({ Items: answers[name] }), { items: answers[name], ...options });
  const shown = make('shown'), other = make('other'), away = make('away', { paused: true }), never = rowIn(document.body, async () => { throw new Error('not opened yet'); }, { paused: true });
  Object.assign(answers, { shown: [{ ...FILM, ImageTags: { Primary: 'sb-1-p1' } }, OTHER], away: [{ ...FILM, Name: 'Episode 1' }] });
  await page.saved({ guard: guarded('show') });
  assert.deepEqual([shown, other, away, never].map(row => row.drawn), [1, 0, 1, 0]);
  assert.match(shown.innerHTML, /sb-1-p1/);
  assert.match(away.textContent, /Episode 1/);
  assert.equal(away.paused, true, 'it stays asleep');

  // JE has hidden the card already: the row does not blink for that.
  shown.firstElementChild.style.display = 'none';
  answers.shown = [OTHER];
  await page.saved({ hidden: hidden('film') });
  assert.equal(shown.drawn, 1);
});

for (const [what, change, { titles = [OTHER], drawn = 0, gone = false } = {}] of [
  ['a film of it was hidden and somebody has gone to another page', async page => {
    await savesItself(page, mine('first', 'film'), true);
    page.window.location.hash = '#/details';
    page.window.dispatchEvent(new page.window.Event('hashchange'));
    await wait(3000);
  }],
  ['a film of it was hidden on another device', page => page.saved({ hidden: hidden('first', 'film') })],
  ['the same, and Jellyfin has thrown the list away before the answer comes', page => page.saved({ hidden: hidden('first', 'film') }), { gone: true }],
  ['a film was let through again on another device', page => page.saved({ hidden: hidden() }), { titles: [FILM, OTHER], drawn: 1 }]
]) test(`the list of films of the old layout is not left loading, and the page stays where it is: ${what}`, async t => {
  const page = await open(t, { server: { hidden: hidden('first') } }), { document, window } = page;
  let top = 700, asked = 0;
  Object.defineProperties(window, { scrollY: { get: () => top }, scrollTo: { value: (x, y) => { top = y; } } });
  const list = filmListIn(document.body, async () => { asked++; if (gone) list.remove(); return { Items: titles, TotalRecordCount: titles.length }; }, { items: drawn ? [OTHER] : [FILM, OTHER] });
  // JE has taken it off the page already.
  if (!drawn) list.firstElementChild.style.display = 'none';
  await change(page);
  assert.deepEqual({ asked, loading: list.loading, drawn: list.drawn, top }, { asked: 1, loading: false, drawn, top: 700 });
});

test('a details page that Back brings again is drawn anew, unseen until its new content is there', async t => {
  const page = await open(t), { document } = page;
  let now = { title: 'The real title', items: [{ Id: 'e1', Name: 'Real name' }] };
  const view = detailsViewIn(document, () => now);
  await view.show(false);
  view.classList.add('hide');
  now = { title: 'Episode 1', items: [{ Id: 'e1', Name: 'Episode 1' }] };
  let list;
  view.slow = new Promise(resolve => { list = resolve; });
  await page.saved({ guard: guarded('show') });
  assert.equal(view.shows, 1, 'nothing is asked for while nobody looks');

  view.show(true);
  assert.equal(view.style.opacity, '0');
  await wait(50);
  assert.equal(view.style.opacity, '');
  assert.match(view.textContent, /Episode 1/);
  assert.equal(view.querySelector('.itemsContainer').style.opacity, '0', 'its episodes are still the old ones');
  list();
  await wait(50);
  assert.equal(view.querySelector('.itemsContainer').style.opacity, '');
  assert.doesNotMatch(view.textContent, /Real/);

  view.classList.add('hide');
  view.show(true);
  assert.equal(view.shows, 2, 'once');
});

for (const old of [false, true]) test(`redrawDetails draws the open details page in place and waits for what is being typed there${old ? ', in a browser before Chrome 88 too' : ''}`, async t => {
  const page = await open(t), { document } = page;
  if (old) withoutIs(t, page);
  const view = detailsViewIn(document, () => ({ title: 'Film', items: [] })), review = view.querySelector('.review');
  await view.show(false);
  review.focus();
  page.plugin.live.redrawDetails();
  await wait(3000);
  assert.equal(view.shows, 1);
  review.blur();
  await wait(1500);
  assert.equal(view.shows, 2);
  assert.equal(view.style.opacity, '');
});

test('redrawDetails for some pages: the open one at once, one out of sight when Back brings it, and no other', async t => {
  const page = await open(t), { document } = page;
  const views = [];
  for (const shown of [true, false, false]) {
    const view = detailsViewIn(document, () => ({ title: 'Episode', items: [] }));
    await view.show(false);
    if (!shown) view.classList.add('hide');
    views.push(view);
  }
  const shows = () => views.map(view => view.shows), [open_, away, other] = views;
  page.plugin.live.redrawDetails(view => view !== open_ && view !== other);
  assert.deepEqual(shows(), [1, 1, 1]);
  page.plugin.live.redrawDetails(view => view !== other);
  assert.deepEqual(shows(), [2, 1, 1]);
  for (const view of [away, other]) { view.show(true); view.classList.add('hide'); }
  assert.deepEqual(shows(), [2, 2, 1]);
});

test('without what JE knows of jellyfin-web the page starts and follows as ever; Jellyfin is asked by its own event', async t => {
  const page = await open(t, { prepare: web => web.root.remove() }), said = [];
  page.window.Events = { trigger: (target, name) => said.push(name) };
  await page.saved({ hidden: hidden('film') });
  assert.deepEqual(said, ['REFRESH_NEEDED']);
  assert.equal(page.plugin.initialized, true);
});

/** What the page itself keeps of the hidden list, and saves: names as it writes them, ids without dashes. */
const mine = (...ids) => ({ items: Object.fromEntries(ids.map(id => [id, { itemId: id, name: 'x', hideScope: 'global' }])), settings: { ...Object.fromEntries(Object.entries(hidden().Settings).map(([name, value]) => [name[0].toLowerCase() + name.slice(1), value])) } });
/** The page has saved its own list. */
async function savesItself(page, list, onlyHides) {
  await page.plugin.live.wrote((async () => { page.server.count++; page.plugin.live.saved({ document: 'hiddenContent', written: list, stamp: page.answer().Live.Stamp, onlyHides }); })());
  await wait(1000);
}

test('a title hidden here: nothing on the page is asked for or drawn again until somebody has left it', async t => {
  const page = await open(t, { server: { hidden: hidden('first') }, prepare: keepAll }), { document } = page, rules = () => page.web.client.getQueryData(['User', USER_A, 'JellyfinEnhanced', 'rules']);
  const list = page.web.add(['User', USER_A, 'Items', 'open'], { data: { Items: [FILM, OTHER] }, active: true }), before = rules();
  let asked = 0;
  const row = rowIn(document.body, async () => { asked++; return { Items: [OTHER] }; }, { items: [FILM, OTHER] });
  Object.assign(page.server, { titles: [OTHER], hidden: hidden('first', 'film') });
  page.web.requests.length = 0;
  await savesItself(page, mine('first', 'film'), true);
  assert.deepEqual([page.web.kept(), page.web.requests, asked], [['Views', 'SystemInfo', 'open'], [], 0], 'what nobody looks at is gone');
  assert.equal(rules(), before, 'a page closed now starts without the open list');

  list.active = false;
  page.web.add(VIEWS.concat('next'), { data: {} });
  await wait(100);
  assert.deepEqual([page.web.requests, page.web.data(list.queryKey).Items], [[list.queryKey], [OTHER]], 'Back brings it without the title');
  assert.notEqual(rules(), before);
  const fresh = await open(t, { server: { hidden: hidden('first', 'film') } });
  assert.equal(rules(), fresh.web.client.getQueryData(['User', USER_A, 'JellyfinEnhanced', 'rules']), 'the same as a page start works out from the server\'s list');

  assert.equal(asked, 0);
  page.window.location.hash = '#/search';
  page.window.dispatchEvent(new page.window.Event('hashchange'));
  await wait(3000);
  assert.deepEqual([asked, row.drawn], [1, 1], 'a row of Home, once somebody has gone elsewhere');
});

test('a title let through here comes back at once', async t => {
  const page = await open(t, { server: { hidden: hidden('film') } });
  page.web.add(LIBRARY, { data: { Items: [OTHER] }, active: true });
  page.web.requests.length = 0;
  Object.assign(page.server, { titles: [FILM, OTHER], hidden: hidden() });
  await savesItself(page, mine(), false);
  assert.deepEqual([page.web.requests, page.web.data(LIBRARY).Items], [[LIBRARY], [FILM, OTHER]]);
});
