import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../../helpers/harness.mjs';
import { liveFixture } from '../../helpers/live.mjs';

// The Hidden Content page while its switch and the one for other users' titles change, on a page that stays open (docs/rewrite/live.md).
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve)); };
const list = name => ({ items: { a: { itemId: 'a', name, type: 'Movie', hideScope: 'global' } }, settings: {} });

async function open(t, allowed = true, theirs = () => list('Their title')) {
  const { live, change } = liveFixture(), asked = [];
  const h = createHarness({ html: '<div class="tabContent is-active"><div id="page"></div></div>', globals: { requestAnimationFrame: fn => fn() },
    apiClient: { getCurrentUserId: () => 'admin', getUrl: (path, params) => `http://jellyfin.test/${path.replace(/^\//, '')}${params ? `?${new URLSearchParams(params)}` : ''}`, ajax: async ({ url }) => { asked.push(url); return url.includes('users') ? { users: [{ userId: 'viewer', userName: 'Viewer', count: 1 }] } : { hiddenContent: theirs() }; } },
    JE: { live, userConfig: { hiddenContent: list('My title') }, pluginConfig: { HiddenContentEnabled: true, HiddenContentAdmin: allowed }, currentSettings: {}, state: {},
      session: { getEpoch: () => 0, isCurrent: () => true, onUserChange: () => () => {}, userScopedKey: key => key },
      t: key => key, toast: () => {}, escapeHtml: String, helpers: { isAdmin: () => true, addCSS: () => {}, onViewPage: () => {}, onBodyMutation: () => {} },
      core: { api: { fetch: async () => ({ Items: [] }) }, ui: { skeletonGrid: () => h.document.createElement('p'), createUnbreakableVirtualList: null } } } });
  t.after(() => h.close());
  for (const name of ['data', 'save', 'dialogs', 'filter', 'buttons', 'styles', 'panel', 'init', 'page-state', 'page-styles', 'page-cards', 'page-admin', 'page-render', 'page-nav', 'page-init']) h.load(`enhanced/hiddencontent/hidden-content-${name}.js`);
  h.JE.initializeHiddenContent();
  h.JE.initializeHiddenContentPage();
  const page = h.document.querySelector('#page'), { state } = h.JE.internals.hiddenContentPage;
  h.JE.hiddenContentPage.renderForCustomTab(page);
  await settle();
  return { ...h, change, page, state, asked, users: () => page.querySelector('.je-hidden-admin-user-filter'),
    admin(values) { Object.assign(h.JE.pluginConfig, values); change({ config: Object.keys(values) }); },
    turn(value) { this.admin({ HiddenContentAdmin: value }); } };
}

test("switched off, another user's list and the dialog over it are gone at once; switched on, the users are offered again", async t => {
  const h = await open(t);
  h.users().value = 'viewer';
  h.users().dispatchEvent(new h.window.Event('change'));
  await new Promise(resolve => { setTimeout(resolve, 20); });
  await settle();
  assert.match(h.page.textContent, /Their title/);
  h.page.querySelector('.je-hidden-admin-edit-toggle').click();
  h.JE.internals.hiddenContentPage.openAdminAddModal();
  h.turn(false);
  assert.doesNotMatch(h.page.textContent, /Their title|Viewer/);
  assert.match(h.page.textContent, /My title/);
  assert.equal(h.users(), null);
  assert.equal(h.document.querySelector('.je-hidden-admin-add-overlay'), null);
  const asked = h.asked.length;
  await settle();
  assert.equal(h.asked.length, asked, 'nothing more is asked for');
  h.turn(true);
  await settle();
  assert.deepEqual([...h.users().options].map(option => option.value), ['', 'viewer']);
  assert.match(h.page.textContent, /My title/);
});

test("after a change of the Spoiler Guard another user's list is read again, on screen or not, and never drawn with the names of before", async t => {
  let name = 'Who did it', type = 'Episode';
  const h = await open(t, true, () => ({ items: { a: { itemId: 'a', name, type, hideScope: 'global' } }, settings: {} })), tab = h.page.parentElement;
  const change = () => { h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed')); };
  const reads = () => h.asked.filter(url => !url.includes('users')).length;
  h.users().value = 'viewer';
  h.users().dispatchEvent(new h.window.Event('change'));
  await new Promise(resolve => { setTimeout(resolve, 20); });
  await settle();
  assert.match(h.page.textContent, /Who did it/);
  tab.classList.remove('is-active');
  name = 'Episode 2';
  change();
  h.JE.hiddenContentPage.renderForCustomTab(h.page);
  assert.doesNotMatch(h.page.textContent, /Who did it/);
  tab.classList.add('is-active');
  await settle();
  assert.match(h.page.textContent, /Episode 2/);
  assert.match(h.page.textContent, /Viewer/, 'still the list of the user they chose');
  name = 'Episode 3';
  change();
  assert.doesNotMatch(h.page.textContent, /Episode 2/);
  await settle();
  assert.match(h.page.textContent, /Episode 3/);
  type = 'Movie';
  change(); await settle();
  const before = reads();
  change(); await settle();
  assert.equal(reads(), before, 'a list without an episode is not read again');
});

test("a window for adding titles, and an open question, go on working when the Spoiler Guard changes meanwhile", async t => {
  const theirs = [{ itemId: 'a', name: 'Who did it', type: 'Episode', hideScope: 'global' }], held = [];
  const h = await open(t, true, () => ({ items: Object.fromEntries(theirs.map(item => [item.itemId, item])), settings: {} })), { ajax } = h.window.ApiClient;
  h.users().value = 'viewer';
  h.users().dispatchEvent(new h.window.Event('change'));
  await new Promise(resolve => { setTimeout(resolve, 20); });
  await settle();
  h.page.querySelector('.je-hidden-admin-edit-toggle').click();
  const parts = h.JE.internals.hiddenContentPage, window = () => h.document.querySelector('.je-hidden-admin-add-overlay');
  h.JE.core.api.fetch = async () => ({ Items: [{ Id: 'new', Name: 'A new film', Type: 'Movie' }] });
  let lists = 0, confirmed = 0;
  h.window.ApiClient.ajax = async request => {
    if (request.type === 'POST') { theirs.push(...JSON.parse(request.data)); return { added: 1 }; }
    const answer = JSON.parse(JSON.stringify(await ajax(request))); // as it is when the server reads it
    if (++lists === 1) await new Promise(resolve => { held.push(resolve); });
    return answer;
  };
  parts.openAdminAddModal();
  parts.showUnhideConfirmation('Unhide?', () => { confirmed++; });
  theirs[0].name = 'Episode 2';
  h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed'));
  await settle();
  assert.doesNotMatch(h.page.textContent, /Who did it/);
  h.document.querySelector('.je-hide-confirm-hide').click();
  assert.equal(confirmed, 1);
  const search = window().querySelector('input');
  search.value = 'new'; search.dispatchEvent(new h.window.Event('input'));
  await new Promise(resolve => { setTimeout(resolve, 320); });
  await settle();
  const hide = window().querySelector('.je-hidden-item-unhide');
  hide.click();
  await settle();
  assert.equal(hide.textContent, 'hidden_content_admin_add_added');
  held[0]();
  await settle();
  assert.match(h.page.textContent, /Episode 2/);
  assert.match(h.page.textContent, /A new film/, 'hidden while the list was being read');
  assert.equal(lists, 2);
});

test('a film guarded after its tab on Home was drawn has a new poster address there; without a change it stays the same', async t => {
  const h = await open(t), tab = h.page.parentElement;
  h.page.className = 'jellyfinenhanced hidden-content';
  Object.assign(h.JE.helpers, { isActiveTabContainer: node => node.closest('.tabContent').classList.contains('is-active'), observeTabContainers: () => {} });
  h.JE.pluginConfig.HiddenContentUseCustomTabs = true;
  h.load('enhanced/hiddencontent/hidden-content-custom-tab.js');
  await settle();
  const poster = () => h.page.querySelector('.je-hidden-item-poster').getAttribute('src');
  const visit = async away => {
    tab.classList.remove('is-active'); h.window.dispatchEvent(new h.window.Event('hashchange'));
    away();
    tab.classList.add('is-active'); h.window.dispatchEvent(new h.window.Event('hashchange'));
    await settle();
  };
  const clear = poster();
  assert.match(clear, /\/Items\/a\/Images\/Primary\?maxWidth=300$/);
  await visit(() => {});
  assert.equal(poster(), clear);
  await visit(() => { h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed')); });
  assert.match(poster(), /\/Items\/a\/Images\/Primary\?maxWidth=300&_sbcb=\d{13}$/);
});
test('a page nobody sees follows when it is shown', async t => {
  const h = await open(t, false), tab = h.page.parentElement;
  assert.equal(h.users(), null);
  tab.classList.remove('is-active');
  const asked = h.asked.length;
  h.turn(true);
  await settle();
  assert.equal(h.asked.length, asked);
  tab.classList.add('is-active');
  h.JE.hiddenContentPage.renderForCustomTab(h.page);
  await settle();
  assert.ok(h.users());
});

test('Hidden Content switched off while somebody is on its page: the list is gone, nothing on it fails any more, and it is back with the switch', async t => {
  const h = await open(t), unhide = h.page.querySelector('.je-hidden-item-unhide');
  h.admin({ HiddenContentEnabled: false });
  assert.equal(h.page.textContent, '');
  // What was on its way: a press, a redraw, the tab shown again, an answer that comes late.
  unhide.click();
  h.window.dispatchEvent(new h.window.CustomEvent('je-hidden-content-changed'));
  h.JE.internals.hiddenContentPage.renderPage();
  h.JE.hiddenContentPage.renderForCustomTab(h.page);
  assert.equal(h.JE.hiddenContentPage.showPage(), false);
  await settle();
  assert.equal(h.page.textContent, '');
  h.admin({ HiddenContentEnabled: true });
  await settle();
  assert.match(h.page.textContent, /My title/);
});

test('switched off, the page with its own address is left for Home', async t => {
  const h = await open(t);
  h.page.remove();
  assert.equal(h.JE.hiddenContentPage.showPage(), true);
  assert.equal(h.window.location.hash, '#/hidden-content');
  h.admin({ HiddenContentEnabled: false });
  await settle();
  assert.equal(h.window.location.hash, '#/home');
  assert.equal(h.document.querySelector('#je-hidden-content-page').matches('.hide'), true);
  assert.equal(h.document.querySelector('#je-hidden-content-container').textContent, '');
});

test('another language: the page says it, its cards too; what is typed in the search stays, with the cursor', async t => {
  const h = await open(t, false), search = () => h.page.querySelector('.je-hidden-content-page-search');
  search().value = 'my';
  search().dispatchEvent(new h.window.Event('input'));
  search().focus();
  search().setSelectionRange(1, 1);
  const say = language => { h.JE.t = key => `${language} ${key}`; h.change({ words: true }); };
  say('de');
  assert.match(search().placeholder, /^de /);
  assert.equal(search().value, 'my');
  assert.equal(h.document.activeElement, search());
  assert.equal(search().selectionStart, 1);
  assert.match(h.page.textContent, /My title/);
  assert.match(h.page.querySelector('.je-hidden-item-unhide').textContent, /^de /);
  // Behind another tab it is not looked at, but it would be shown as it is.
  h.page.parentElement.classList.remove('is-active');
  say('fr');
  assert.match(search().placeholder, /^fr /);
});
