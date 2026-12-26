import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../../helpers/harness.mjs';

// An administrator adding titles to another user's hidden list: what the search offers and what a click changes.
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve)); };
const FILM = '646003098f4dc870953118d252d50fb6', DASHED = '64600309-8f4d-c870-9531-18d252d50fb6';
const libraryFilm = { Id: FILM, Name: 'Alpha', Type: 'Movie', ProviderIds: { Tmdb: '603' } };

async function search(t, { theirs = [], own = {}, library = [], seerr = [], added = 1 }) {
  const posts = [], timers = [];
  const h = createHarness({ globals: { requestAnimationFrame: fn => fn(), setTimeout: fn => timers.push(fn), clearTimeout: () => {} },
    apiClient: { getCurrentUserId: () => 'admin', ajax: async request => { posts.push(JSON.parse(request.data)); return { success: true, added }; } },
    JE: { userConfig: { hiddenContent: { items: own, settings: {} } }, pluginConfig: { HiddenContentEnabled: true, JellyseerrEnabled: true }, currentSettings: {}, state: {},
      session: { getEpoch: () => 0, isCurrent: () => true, onUserChange: () => () => {}, userScopedKey: key => key },
      t: key => key, toast: () => {}, escapeHtml: String, helpers: { isAdmin: () => true, addCSS: () => {}, onViewPage: () => {}, onBodyMutation: () => {} },
      core: { api: { fetch: async () => ({ Items: library }) }, ui: {} }, jellyseerrAPI: { search: async () => ({ results: await seerr }) } } });
  t.after(() => h.close());
  for (const name of ['data', 'save', 'dialogs', 'filter', 'buttons', 'styles', 'panel', 'init', 'page-state', 'page-styles', 'page-cards', 'page-admin', 'page-render', 'page-nav', 'page-init', 'page-entry']) h.load(`enhanced/hiddencontent/hidden-content-${name}.js`);
  h.JE.initializeHiddenContent();
  const { state, openAdminAddModal } = h.JE.internals.hiddenContentPage;
  Object.assign(state, { selectedAdminUserId: 'viewer', adminItemsUserId: 'viewer', adminUserName: 'Viewer', adminEditMode: true, adminItems: theirs, adminUsers: [{ userId: 'viewer', userName: 'Viewer', count: theirs.length }] });
  openAdminAddModal();
  const overlay = h.document.querySelector('.je-hidden-admin-add-overlay'), input = overlay.querySelector('input');
  input.value = 'alpha'; input.dispatchEvent(new h.window.Event('input')); timers.pop()(); await settle();
  const cards = [...overlay.querySelectorAll('.je-hidden-item-card')];
  return { state, posts, overlay, names: cards.map(card => card.querySelector('.je-hidden-item-name').textContent), buttons: cards.map(card => card.querySelector('button')) };
}

/** Off: not to be pressed at all (`disabled`), or while it works and after, when it keeps the focus. */
const off = control => control.disabled || control.getAttribute('aria-disabled') === 'true';

test('a title the user removed from one home row only can still be hidden everywhere', async t => {
  for (const id of [FILM, DASHED]) {
    const { state, posts, buttons: [button] } = await search(t, { theirs: [{ _key: id, itemId: id, name: 'Their Alpha', type: 'Movie', hideScope: 'continuewatching' }], library: [libraryFilm] });
    assert.equal(off(button), false);
    button.click(); assert.deepEqual([off(button), button.disabled], [true, false], 'a remote keeps its place'); button.click(); await settle();
    assert.equal(posts.length, 1);
    assert.equal(posts[0][0].itemId, FILM);
    assert.equal(button.textContent, 'hidden_content_admin_add_added');
    // The entry the user has now covers everything; it is not listed or counted twice.
    assert.deepEqual(state.adminItems.map(({ _key, name, hideScope }) => [_key, name, hideScope]), [[id, 'Their Alpha', 'global']]);
    assert.equal(state.adminUsers[0].count, 1);
  }
});

test('a title hidden everywhere is shown as already hidden whichever way its id is written', async t => {
  const { buttons: [button] } = await search(t, { theirs: [{ _key: DASHED, itemId: DASHED, type: 'Movie', hideScope: 'global' }], library: [libraryFilm] });
  assert.equal(button.disabled, true);
  assert.equal(button.textContent, 'hidden_content_admin_add_already');
});

test('a title the server says was hidden already is not shown as added', async t => {
  const { state, buttons: [button] } = await search(t, { library: [libraryFilm], added: 0 });
  button.click(); await settle();
  assert.equal(button.textContent, 'hidden_content_admin_add_already');
  assert.equal(off(button), true);
  assert.equal(state.adminUsers[0].count, 0);
});

test('a film and a show with the same TMDB number are offered, and hidden, separately', async t => {
  const { state, names, buttons } = await search(t, { library: [libraryFilm], theirs: [{ _key: 'tmdb-7', itemId: '', tmdbId: '7', type: 'Movie', hideScope: 'global' }],
    seerr: [{ id: 603, mediaType: 'tv', name: 'Alpha show' }, { id: 7, mediaType: 'tv', name: 'Alpha seven' }] });
  assert.deepEqual(names, ['Alpha', 'Alpha show', 'Alpha seven']);
  buttons[2].click(); await settle();
  assert.deepEqual(state.adminItems.map(item => item._key), ['tmdb-7', 'tmdb-tv-7']);
});

test('a title the administrator hid for themselves is found for another user', async t => {
  const own = { [DASHED]: { itemId: DASHED, name: 'The Alpha Film', type: 'Movie', tmdbId: '603', hideScope: 'global' }, other: { itemId: 'other', name: 'Beta', type: 'Movie' }, e: { itemId: 'e', name: 'Alpha episode', type: 'Episode' } };
  // Filter Search takes it out of the library results; Seerr has it linked to the library item.
  const { names, posts, buttons: [button] } = await search(t, { own, seerr: [{ id: 603, mediaType: 'movie', title: 'The Alpha Film', mediaInfo: { jellyfinMediaId: FILM } }] });
  assert.deepEqual(names, ['The Alpha Film']);
  button.click(); await settle();
  assert.equal(posts[0][0].itemId, DASHED);
});

test('a title Seerr links to the library but the library search did not list is hidden by its library id', async t => {
  const { names, posts, buttons: [button] } = await search(t, { seerr: [{ id: 603, mediaType: 'movie', title: 'Alpha', mediaInfo: { jellyfinMediaId: FILM } }] });
  assert.deepEqual(names, ['Alpha']);
  button.click(); await settle();
  assert.deepEqual([posts[0][0].itemId, posts[0][0].tmdbId], [FILM, '603']);
});

test('the library\'s titles are offered while Seerr is still being asked, and stay where they are when it answers or fails', async t => {
  for (const [end, names, failed] of [['resolve', ['Alpha', 'Alpha show'], 0], ['reject', ['Alpha'], 1]]) {
    const answer = Promise.withResolvers(), { overlay, names: first } = await search(t, { library: [libraryFilm], seerr: answer.promise });
    assert.deepEqual(first, ['Alpha']);
    const [card] = overlay.querySelectorAll('.je-hidden-item-card');
    answer[end](end === 'resolve' ? [{ id: 9, mediaType: 'tv', name: 'Alpha show' }] : new Error('down')); await settle();
    const now = [...overlay.querySelectorAll('.je-hidden-item-card')];
    assert.deepEqual(now.map(each => each.querySelector('.je-hidden-item-name').textContent), names);
    assert.equal(now[0], card);
    assert.equal(overlay.querySelector('.je-hidden-management-grid').firstElementChild, card);
    assert.equal(overlay.querySelectorAll('.je-hidden-management-empty').length, failed);
  }
});
