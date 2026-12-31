// The Hidden Content page with a long list: what is drawn, and when. Counted, not timed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../../helpers/harness.mjs';
import { checkPhoneBack, checkWindow, pressEnter } from '../../helpers/window-keys.mjs';
import { scrolling } from '../../helpers/on-screen.mjs';
import { settle } from '../../helpers/runtime/clock.mjs';

// In the order of js/component-scripts.json.
const MODULES = ['data', 'save', 'dialogs', 'filter', 'buttons', 'styles', 'panel', 'init', 'page-entry', 'page-state', 'page-styles', 'page-admin', 'page-cards', 'page-render', 'page-nav', 'page-init'];
const film = number => ({ itemId: `film${number}`, name: `Film ${number}`, type: 'Movie', hideScope: 'global', hiddenAt: new Date(1.7e12 - number * 1000).toISOString() });
const episode = (show, number) => ({ itemId: `${show}e${number}`, name: `Part ${number}`, type: 'Episode', seriesId: show, seriesName: `Show ${show}`, seasonNumber: 1, episodeNumber: number, hiddenAt: '2026-01-01T00:00:00Z' });
const listed = items => Object.fromEntries(items.map(item => [item.itemId, item]));

function start(t, items, { admin = false, users, theirs, answer = { success: true } } = {}) {
  const screen = scrolling();
  const h = createHarness({
    html: '<div id="indexPage"><div class="tabContent is-active"><div id="page"></div></div></div>',
    globals: { IntersectionObserver: screen.IntersectionObserver, requestAnimationFrame: callback => callback(), setTimeout: () => 0, clearTimeout() {} },
    apiClient: { getCurrentUserId: () => 'me', ajax: async ({ url }) => url.includes('/admin/hidden-content-users') ? await users : url.includes('/admin/hidden-content/') ? { hiddenContent: { items: theirs, settings: {} } } : answer },
    JE: {
      userConfig: { hiddenContent: items && { items: listed(items), settings: {} } }, pluginConfig: { HiddenContentEnabled: true }, currentSettings: {}, state: {},
      session: { getEpoch: () => 0, isCurrent: () => true, onUserChange: () => () => {}, userScopedKey: key => key },
      t: key => key, toast() {}, escapeHtml: String, core: { api: {}, ui: { skeletonGridHtml: () => '' } },
      helpers: { isAdmin: () => admin, addCSS() {}, onViewPage() {}, onBodyMutation() {} },
    },
  });
  t.after(() => h.close());
  h.window.history.replaceState({}, '', '#/home');
  for (const name of MODULES) h.load(`enhanced/hiddencontent/hidden-content-${name}.js`);
  h.JE.initializeHiddenContent(); h.JE.initializeHiddenContentPage();
  let made = 0;
  const { createItemCard } = h.JE.hiddenContent;
  h.JE.hiddenContent = { ...h.JE.hiddenContent, createItemCard: (...args) => { made++; return createItemCard(...args); } };
  const root = h.document.getElementById('page');
  return {
    ...h, root, screen, page: h.JE.internals.hiddenContentPage, show: () => h.JE.hiddenContentPage.renderForCustomTab(root),
    get made() { return made; },
    cards: () => [...root.querySelectorAll('.je-hidden-item-card')],
    names: () => [...root.querySelectorAll('.je-hidden-item-name')].map(name => name.textContent),
    search(text) { const box = root.querySelector('input'); box.value = text; box.dispatchEvent(new h.window.Event('input', { bubbles: true })); },
    unhide(card) { card.querySelector('.je-hidden-item-unhide').click(); h.document.querySelector('.je-hide-confirm-hide').click(); },
  };
}
const films = count => Array.from({ length: count }, (_, index) => film(index));

test('only the cards near the screen are made, and the rest as the user scrolls down to them', t => {
  const h = start(t, films(2000)); h.show();
  assert.equal(h.made, 24);
  assert.equal(h.root.querySelector('h1 .je-page-count').textContent, '2000', 'the count is of the whole list');
  h.screen.scroll(); h.screen.scroll();
  assert.deepEqual(h.names(), films(72).map(item => item.name), 'in order, each once');
});

test('a list that did not come with the start-up answers is asked for when the page is shown, and again at a press', async t => {
  let answer = deferred(); const asked = [], h = start(t, films(3));
  h.JE.core.ui.skeletonGrid = () => Object.assign(h.document.createElement('div'), { className: 'loading' });
  const { ajax } = h.window.ApiClient; h.window.ApiClient.ajax = request => request.url.includes('/hidden-content.json') ? (asked.push(request.type), answer.promise) : ajax(request);
  h.JE.userConfig.hiddenContent = null; h.document.dispatchEvent(new h.window.Event('je:user-data-loaded'));
  h.show(); await settle();
  assert.deepEqual([asked.length, h.root.querySelectorAll('.loading').length, h.cards().length], [1, 1, 0], 'it is being read, and nothing says the list is empty');
  answer.reject(new Error('the server is away')); await settle();
  assert.match(h.root.textContent, /hidden_content_admin_load_error/); assert.equal(asked.length, 1, 'not asked again and again');
  answer = deferred(); h.root.querySelector('button').click(); await settle();
  answer.resolve({ items: listed(films(3)), settings: {} }); await settle();
  assert.equal(asked.length, 2); assert.deepEqual(h.names(), ['Film 0', 'Film 1', 'Film 2']);
});

test('a list whose file is damaged: the page and the Manage dialog say so and let the person start anew, and nothing else is drawn', async t => {
  const h = start(t, films(3)), sent = [];
  h.JE.core.ui.skeletonGrid = () => h.document.createElement('div');
  let damaged = true;
  h.window.ApiClient.ajax = async request => {
    if (request.type === 'POST') { sent.push(JSON.parse(request.data)); damaged = false; return { success: true }; }
    if (damaged) throw { status: 500, json: async () => ({ damaged: true, readable: { items: listed(films(1)), settings: {} } }) };
    return { items: listed(films(1)), settings: {} };
  };
  h.JE.userConfig.hiddenContent = null; h.document.dispatchEvent(new h.window.Event('je:user-data-loaded')); await settle();
  h.JE.hiddenContent.showManagementPanel();
  const panel = h.document.querySelector('.je-hidden-management-panel');
  assert.match(panel.textContent, /hidden_content_damaged/); assert.equal(panel.querySelectorAll('.je-hidden-item-card').length, 0);
  h.show(); await settle();
  for (const place of [h.root, panel]) assert.match(place.textContent, /hidden_content_damaged.*start_anew/);
  assert.equal(h.cards().length, 0);

  const press = async (place, answer) => {
    const start = [...place.querySelectorAll('button')].find(button => button.textContent === 'start_anew');
    start.focus(); start.click(); await settle();
    const question = h.document.querySelector('.je-question');
    assert.match(question.textContent, /start_anew_confirm/);
    question.querySelector(answer).click(); await settle();
  };
  await press(h.root, '.je-question-no');
  assert.deepEqual(sent, [], 'only after a yes');
  h.JE.core.ui.isTvLayout = () => true;
  await press(panel, '.je-question-yes');
  assert.deepEqual(sent, [{ StartAnew: true }]);
  assert.ok(h.document.activeElement.matches('.je-hidden-management-panel button'), 'a remote goes on inside the window, not on the page behind it');
  assert.deepEqual(h.names(), ['Film 0']);
  assert.equal(panel.querySelectorAll('.je-hidden-item-card').length, 1);
  assert.doesNotMatch(h.root.textContent + panel.textContent, /damaged|start_anew/);
});

test('a list that did not come with the start-up answers is asked for at once, without the page', async t => {
  const h = start(t, null, { answer: { items: listed(films(2)), settings: {} } });
  await settle();
  assert.equal(h.JE.hiddenContent.isHidden('film1'), true);
});

test('the Manage dialog draws the same way', t => {
  const h = start(t, films(500)); h.JE.hiddenContent.showManagementPanel();
  const cards = () => h.document.querySelectorAll('.je-hidden-management-grid .je-hidden-item-card').length;
  assert.equal(cards(), 48); h.screen.scroll(); assert.equal(cards(), 96);
  h.document.querySelector('.je-hidden-management-close').click(); assert.equal(h.screen.watching, 0);
});

test('typing finds entries that are not drawn yet, and keeps the search box and the cards that still match', t => {
  const h = start(t, films(2000)); h.show();
  const box = h.root.querySelector('input'), first = h.cards()[1];
  h.search('film 1');
  assert.equal(h.root.querySelector('input'), box); assert.equal(h.cards()[0], first, 'the card of Film 1');
  h.search('film 1999');
  assert.deepEqual(h.names(), ['Film 1999']);
  const made = h.made;
  h.search('');
  assert.equal(h.made, made, 'going back makes no card again');
  assert.equal(h.cards()[1], first);
  assert.equal(h.screen.watching, 1, 'the lists drawn before no longer grow');
});

test('coming back to an unchanged page draws nothing; a changed one keeps the cards it had', async t => {
  const h = start(t, films(100)); h.show(); h.screen.scroll();
  const changes = []; new h.window.MutationObserver(records => changes.push(...records)).observe(h.root, { childList: true, subtree: true, attributes: true });
  h.show(); await settle();
  assert.equal(changes.length, 0);
  // Something is hidden from a row of Home while the page's tab is kept there.
  const [, second] = h.cards(), made = h.made, tab = h.root.closest('.tabContent');
  tab.classList.remove('is-active');
  h.JE.hiddenContent.unhideItem('film0'); await settle();
  assert.equal(changes.length, 0, 'nobody sees the page: it is not drawn');
  tab.classList.add('is-active'); h.show();
  assert.equal(h.cards()[0], second); assert.equal(h.cards().length, 48, 'as many cards as there were');
  assert.equal(h.made, made + 1, 'only the one that moved up');
});

test('a show with hundreds of entries lists them when it is opened, and stays open when another entry goes', t => {
  const h = start(t, [film(1), ...Array.from({ length: 300 }, (_, index) => episode('s', index + 1))]); h.show();
  const rows = () => h.root.querySelectorAll('.je-hidden-group-item').length;
  assert.equal(rows(), 0);
  h.root.querySelector('.je-hidden-group-expand').click(); assert.equal(rows(), 300);
  h.unhide(h.cards()[0]);
  assert.equal(h.cards().length, 0); assert.equal(rows(), 300);
  assert.ok(h.root.querySelector('.je-hidden-group-items').classList.contains('expanded'));
});

test('whether a show is open and whether only scoped entries are listed is said to a screen reader too', t => {
  const h = start(t, [episode('a', 1), episode('a', 2), { ...episode('b', 1), hideScope: 'nextup' }, { ...episode('b', 2), hideScope: 'nextup' }]); h.show();
  const open = () => [...h.root.querySelectorAll('.je-hidden-group-expand')].map(button => button.getAttribute('aria-expanded'));
  const scoped = () => h.root.querySelector('.je-hidden-scoped-filter');
  assert.deepEqual([open(), scoped().getAttribute('aria-pressed')], [['false', 'false'], 'false']);
  h.root.querySelector('.je-hidden-group-expand').click(); assert.deepEqual(open(), ['true', 'false']);
  h.show(); h.page.renderPage(); assert.deepEqual(open(), ['true', 'false'], 'after a redraw');
  h.root.querySelector('.je-hidden-group-expand').click(); assert.deepEqual(open(), ['false', 'false']);
  h.root.querySelector('.je-hidden-expand-all-btn').click(); assert.deepEqual(open(), ['true', 'true']);
  scoped().click(); assert.deepEqual([open(), scoped().getAttribute('aria-pressed')], [['true'], 'true']);
  h.page.renderPage(); assert.equal(scoped().getAttribute('aria-pressed'), 'true', 'after a redraw');
  scoped().click(); assert.equal(scoped().getAttribute('aria-pressed'), 'false');
});

test('Expand all also opens the shows that are drawn later', t => {
  const h = start(t, Array.from({ length: 60 }, (_, show) => [episode(`s${show}`, 1), episode(`s${show}`, 2)]).flat()); h.show();
  const open = () => h.root.querySelectorAll('.je-hidden-group-items.expanded').length;
  h.root.querySelector('.je-hidden-expand-all-btn').click(); assert.equal(open(), 24);
  h.screen.scroll(); assert.equal(open(), 48);
  h.root.querySelector('.je-hidden-expand-all-btn').click(); assert.equal(open(), 0);
  h.screen.scroll(); assert.equal(open(), 0);
});

test('an administrator looking at another list gets no unhide button, also on cards and rows made later', async t => {
  const theirs = listed([...films(60), ...Array.from({ length: 60 }, (_, show) => [episode(`s${show}`, 1), episode(`s${show}`, 2)]).flat()]);
  const h = start(t, films(1), { admin: true, users: { users: [{ userId: 'bob', userName: 'Bob', count: 180 }] }, theirs }); h.show(); await settle();
  assert.equal(h.root.querySelectorAll('.je-hidden-item-unhide').length, 1);
  await h.page.onAdminUserChange('bob');
  const controls = () => h.root.querySelectorAll('.je-hidden-item-unhide, .je-hidden-group-unhide, .je-hidden-group-item-unhide, .je-hidden-group-unhide-all').length;
  assert.equal(h.cards().length, 24); assert.equal(controls(), 0);
  h.root.querySelector('.je-hidden-expand-all-btn').click(); h.screen.scroll();
  assert.equal(h.cards().length, 48); assert.ok(h.root.querySelectorAll('.je-hidden-group-item').length >= 48); assert.equal(controls(), 0);
  h.root.querySelector('.je-hidden-admin-edit-toggle').click();
  assert.ok(controls() > 0, 'editing makes the cards anew, with their buttons');
  h.root.querySelector('.je-hidden-admin-edit-toggle').click(); h.screen.scroll();
  assert.equal(controls(), 0);
});

test('the page drawn before the address names its tab keeps working', async t => {
  const users = deferred();
  const h = start(t, films(3), { admin: true, users: users.promise }); h.show();
  h.window.history.replaceState({}, '', '#/home?tab=4'); h.window.dispatchEvent(new h.window.Event('hashchange'));
  users.resolve({ users: [{ userId: 'bob', userName: 'Bob', count: 2 }] }); await settle();
  assert.ok(h.root.querySelector('.je-hidden-admin-user-filter'), 'the list of users arrives');
  h.unhide(h.cards()[0]);
  assert.deepEqual(h.names(), ['Film 1', 'Film 2']);
});

test('the windows of the hidden list hold the keyboard, and after an entry has gone the focus is on the next one', async t => {
  const h = start(t, films(3)), { document } = h; h.show();
  const button = index => h.cards()[index].querySelector('.je-hidden-item-unhide');
  const confirmation = await checkWindow(h, { opener: button(1), open: () => button(1).click(), find: () => document.querySelector('.je-hide-confirm-overlay') });
  confirmation.back();
  button(1).focus(); h.unhide(h.cards()[1]);
  assert.deepEqual(h.names(), ['Film 0', 'Film 2']);
  assert.equal(document.activeElement, button(1), 'Film 2 stands there now');

  const opener = document.body.appendChild(document.createElement('button'));
  const manage = await checkWindow(h, { opener, open: () => h.JE.hiddenContent.showManagementPanel(), find: () => document.querySelector('.je-hidden-management-overlay') });
  manage.back();
  const asked = await checkWindow(h, { opener, open: () => h.JE.hiddenContent.confirmAndHide(film(9), () => {}), find: () => document.querySelector('.je-hide-confirm-overlay') });
  asked.back();
});

for (const [name, open, find, opens] of [
  ['the question before a title is hidden', h => h.JE.hiddenContent.confirmAndHide(film(9), () => {}), '.je-hide-confirm-overlay'],
  ['the question before a title is taken back', h => h.cards()[1].querySelector('.je-hidden-item-unhide').click(), '.je-hide-confirm-overlay'],
  ['the list of hidden titles', h => h.JE.hiddenContent.showManagementPanel(), '.je-hidden-management-overlay', h => h.document.querySelector('.je-hidden-management-overlay .je-hidden-item-name').click()],
]) test(`on a phone Back closes ${name} and the page stays`, async t => {
  const h = start(t, films(3)); h.show();
  Object.assign(h.window, { setTimeout, clearTimeout }); // (A step back in the history needs them.)
  await checkPhoneBack(h, { open: () => open(h), find: () => h.document.querySelector(find), opens: opens && (() => opens(h)) });
});

test('on a phone Back closes the question over the list of hidden titles first, then the list', async t => {
  const h = start(t, films(3)), { window, document } = h; h.show();
  Object.assign(window, { setTimeout, clearTimeout });
  document.documentElement.classList.add('layout-mobile');
  delete h.JE.core.ui; h.load('core/ui-kit.js');
  window.history.pushState({}, '', '#/details?id=1');
  h.JE.hiddenContent.showManagementPanel(); h.JE.hiddenContent.confirmAndHide(film(9), () => {});
  const seen = async () => { window.history.back(); await settle(); return [window.location.hash, !!document.querySelector('.je-hidden-management-overlay'), !!document.querySelector('.je-hide-confirm-overlay')]; };
  assert.deepEqual([await seen(), await seen()], [['#/details?id=1', true, false], ['#/details?id=1', false, false]]);
});

test('in the window of hidden titles a key held down takes one title back, and the next press the next one', t => {
  const h = start(t, films(3)); h.JE.hiddenContent.showManagementPanel();
  const buttons = () => [...h.document.querySelectorAll('.je-hidden-management-grid .je-hidden-item-unhide')];
  buttons()[0].focus(); pressEnter(h); pressEnter(h, true);
  assert.equal(buttons().length, 2, 'one press, one title'); assert.equal(h.document.activeElement, buttons()[0]);
  pressEnter(h); assert.equal(buttons().length, 1);
});

test('hiding a title looks at no other entry, however long the list is; taking one back goes through the list once and never again', t => {
  const work = count => {
    const h = start(t, films(count)), text = h.window.String.prototype, lower = text.toLowerCase, { hiddenContent } = h.JE;
    let looked = 0; text.toLowerCase = function () { looked++; return lower.call(this); };
    const each = [
      () => hiddenContent.hideItem({ ...film(9999), tmdbId: '77' }), () => h.document.querySelector('.je-undo-btn').click(),
      () => hiddenContent.hideItem({ ...film(9999), tmdbId: '77' }), () => hiddenContent.unhideItem('FILM-9999'),
      () => hiddenContent.hideItem({ ...film(9999), tmdbId: '77' }), () => hiddenContent.unhideTitle({ tmdbId: 77, mediaType: 'movie' }),
      () => hiddenContent.markScopedHidden('film9999', 'nextup'),
    ].map(step => { looked = 0; step(); return looked; });
    assert.equal(hiddenContent.getHiddenCount(), count + 1);
    return each;
  };
  const few = work(2), many = work(2000);
  assert.ok(few.every(Boolean), 'each step compares the title itself');
  assert.ok(many[1] - few[1] < 2 * 2000, 'the first Undo: which entries belong to which title');
  assert.deepEqual(many.toSpliced(1, 1), few.toSpliced(1, 1));
});

test('after changes one by one the lookups say what they say when they are built from the whole list', t => {
  const dashed = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', plain = dashed.replaceAll('-', ''), h = start(t, [film(1), film(2)]), { hiddenContent } = h.JE, own = h.JE.internals.hiddenContent;
  const says = () => ({
    everywhere: [...own.hiddenIdSet].sort(), rows: [...own.hiddenIdsByScope].map(([row, ids]) => [row, [...ids].sort()]).filter(([, ids]) => ids.length).sort(),
    numbers: [5, 6, 7].flatMap(id => ['movie', 'tv'].map(kind => hiddenContent.isHiddenByTmdbId(id, kind))),
  });
  const same = step => { const now = says(); own.rebuildSets(); assert.deepEqual(now, says(), step); return now; };
  hiddenContent.hideItem({ itemId: plain, name: 'A', type: 'Movie', tmdbId: 5, hideScope: 'nextup' });
  assert.deepEqual(same('hidden in one row').rows, [['nextup', [plain]]]);
  hiddenContent.markScopedHidden(dashed, 'continuewatching');
  assert.deepEqual(same('and in another, under the ID with dashes').rows, [['homesections', [plain]]]);
  hiddenContent.hideItem({ itemId: plain, name: 'A', type: 'Movie', tmdbId: 5 });
  assert.deepEqual(same('then everywhere'), { everywhere: ['film1', 'film2', plain].sort(), rows: [], numbers: [true, false, false, false, false, false] });
  hiddenContent.hideItem({ name: 'B', type: 'Series', tmdbId: 5 }); hiddenContent.hideItem({ name: 'C', tmdbId: 6 });
  assert.deepEqual(same('a show with the number of the film, and a title of no known kind').numbers, [true, true, true, true, false, false]);
  hiddenContent.unhideTitle({ tmdbId: 5, mediaType: 'movie' });
  assert.deepEqual(same('the film again, not the show'), { everywhere: ['film1', 'film2'], rows: [], numbers: [false, true, true, true, false, false] });
  hiddenContent.unhideAll();
  assert.deepEqual(same('nothing'), { everywhere: [], rows: [], numbers: [false, false, false, false, false, false] });
});

test('a letter that changes nothing in the list, or is followed by another at once, draws nothing', t => {
  const h = start(t, [...films(30), ...films(3).map(item => ({ ...item, itemId: `x${item.itemId}`, name: `Other ${item.name}` }))]), later = [];
  h.JE.core.dom = { afterNextPaint: callback => { later.push(callback); } };
  h.show();
  const paint = () => { for (const callback of later.splice(0)) callback(); };
  const watch = new h.window.MutationObserver(() => {}); watch.observe(h.root, { childList: true, subtree: true });
  const drawn = () => { const { length } = watch.takeRecords(); return length > 0; };
  h.search('o'); h.search('ot'); h.search('oth');
  assert.equal(drawn(), false, 'the letters come first');
  paint();
  assert.deepEqual([h.names().length, drawn()], [3, true]);
  h.search('othe'); paint(); h.search('other'); paint();
  assert.equal(drawn(), false, 'the same three');
});

test('a list below a full one starts with its first cards only', t => {
  const h = start(t, [...films(100), ...Array.from({ length: 100 }, (_, index) => ({ itemId: `person${index}`, name: `Person ${index}`, type: 'Person', hideScope: 'global' }))]);
  h.show();
  assert.deepEqual([...h.root.querySelectorAll('[data-section]')].map(section => section.querySelectorAll('.je-hidden-item-card').length), [24, 6]);
});

test('an entry that is unhidden is off the page in the press', t => {
  const h = start(t, films(3)); h.show();
  h.cards()[1].querySelector('.je-hidden-item-unhide').click(); h.document.querySelector('.je-hide-confirm-hide').click();
  assert.deepEqual(h.names(), ['Film 0', 'Film 2']);
  h.JE.hiddenContent.showManagementPanel();
  h.document.querySelector('.je-hidden-management-grid .je-hidden-item-unhide').click();
  assert.equal(h.document.querySelectorAll('.je-hidden-management-grid .je-hidden-item-card').length, 1);
});

test('an administrator\'s choice of users comes without the page being drawn again, and stays while it is read anew', async t => {
  const answers = [deferred(), deferred()]; let asked = 0;
  const h = start(t, films(3), { admin: true, theirs: {} }), { ajax } = h.window.ApiClient, them = count => ({ users: [{ userId: 'you', userName: 'You', count }] });
  h.window.ApiClient.ajax = request => request.url.includes('/admin/hidden-content-users') ? answers[asked++].promise : ajax(request);
  h.show();
  const users = () => h.root.querySelector('.je-hidden-admin-user-filter'), box = h.root.querySelector('input'), [card] = h.cards();
  box.focus();
  assert.equal(users(), null);
  answers[0].resolve(them(1)); await settle();
  assert.deepEqual([...users().options].map(option => option.text), ['hidden_content_admin_view_own', 'You (1)']);
  assert.deepEqual([h.root.querySelector('input'), h.document.activeElement, h.cards()[0]], [box, box, card]);
  assert.equal(users().nextElementSibling.className, 'je-hidden-content-page-unhide-all');
  // The administrator unhides something of their own: the users are read again, and are there meanwhile.
  h.JE.hiddenContent.unhideItem('film2'); await settle();
  assert.equal(asked, 2);
  const same = users();
  assert.ok(same);
  answers[1].resolve(them(2)); await settle();
  assert.equal(users(), same);
  assert.equal(same.options[1].text, 'You (2)');
});

test('a user chosen while the users are read again is called by name, and they are read once', async t => {
  const again = deferred(); let asked = 0;
  const h = start(t, films(3), { admin: true, theirs: {} }), { ajax } = h.window.ApiClient, them = count => ({ users: [{ userId: 'you', userName: 'You', count }] });
  h.window.ApiClient.ajax = request => request.url.includes('/admin/hidden-content-users') ? (asked++ ? again.promise : them(1)) : ajax(request);
  h.JE.t = (key, values) => [key, ...Object.values(values ?? {})].join(' ');
  h.show(); await settle();
  h.JE.hiddenContent.unhideItem('film2'); await settle();
  await h.page.onAdminUserChange('you');
  assert.match(h.root.querySelector('.je-hidden-admin-viewing-badge').textContent, /You/);
  again.resolve(them(2)); await settle();
  assert.deepEqual([asked, h.root.querySelector('.je-hidden-admin-user-filter').options[1].text], [2, 'You (2)']);
});

test('what another user still has hidden after a refusal is shown as before, with one sentence', async t => {
  const h = start(t, films(1), { admin: true, users: { users: [{ userId: 'you', userName: 'You', count: 1 }] }, theirs: listed(films(2)) }), said = [];
  h.JE.toast = text => { said.push(text); };
  h.show(); await settle();
  await h.page.onAdminUserChange('you'); await settle();
  h.root.querySelector('.je-hidden-admin-edit-toggle').click();
  const { ajax } = h.window.ApiClient; h.window.ApiClient.ajax = request => request.url.endsWith('/unhide') ? Promise.reject(new Error('no')) : ajax(request);
  const [card] = h.cards();
  card.querySelector('.je-hidden-item-unhide').click(); h.document.querySelector('.je-hide-confirm-hide').click();
  assert.ok(card.classList.contains('je-hidden-item-removing'), 'at once');
  await settle();
  assert.deepEqual([h.cards().length, h.cards()[0].classList.contains('je-hidden-item-removing'), said.length], [2, false, 1]);
});

test('an entry in the card of a show that could not be unhidden for another user is shown as before', async t => {
  const h = start(t, films(1), { admin: true, users: { users: [{ userId: 'you', userName: 'You', count: 2 }] }, theirs: listed([episode('s', 1), episode('s', 2)]) });
  h.show(); await settle();
  await h.page.onAdminUserChange('you'); await settle();
  h.root.querySelector('.je-hidden-admin-edit-toggle').click();
  const { ajax } = h.window.ApiClient; h.window.ApiClient.ajax = request => request.url.endsWith('/unhide') ? Promise.reject(new Error('no')) : ajax(request);
  h.root.querySelector('.je-hidden-group-expand').click();
  const opacity = () => [...h.root.querySelectorAll('.je-hidden-group-item')].map(row => row.style.opacity);
  h.root.querySelector('.je-hidden-group-item-unhide').click(); h.document.querySelector('.je-hide-confirm-hide').click();
  assert.deepEqual(opacity(), ['0.3', ''], 'at once');
  await settle();
  assert.deepEqual(opacity(), ['', '']);
});
