import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, plain } from '../../helpers/harness.mjs';
import { liveFixture } from '../../helpers/live.mjs';

// Hidden Content on a page that stays open (docs/rewrite/live.md): the administrator's switch, and the list as another
// tab, another device or an administrator changed it. A title that is hidden now is gone in the same task.
const GONE = 'a'.repeat(32), SHOWN = 'b'.repeat(32);
const entry = id => ({ itemId: id, name: id, type: 'Movie', hideScope: 'global' });
const list = (...ids) => ({ items: Object.fromEntries(ids.map(id => [id, entry(id)])), settings: {} });

function setup(t, { stored = list(GONE), on = true, read = () => ({ items: {}, settings: {} }) } = {}) {
  const { live, change, waited } = liveFixture();
  const h = createHarness({ url: 'http://jellyfin.test/web/#/movies', html: [GONE, SHOWN].map(id => `<div class="card" data-id="${id}"><div class="cardBox"></div></div>`).join(''),
    globals: { requestAnimationFrame: fn => fn(), setTimeout: () => 0 }, apiClient: { ajax: async () => read() },
    JE: { live, userConfig: { hiddenContent: stored }, t: key => key, currentSettings: {}, pluginConfig: { HiddenContentEnabled: on }, escapeHtml: String, initialized: true,
      jellyseerrAPI: { resolveJellyseerrBaseUrl: () => '' }, cdn: { url: path => path, selfhst: path => path },
      session: { getEpoch: () => 0, isCurrent: () => true, onUserChange: () => () => {}, userScopedKey: key => key } } });
  t.after(() => h.close());
  for (const name of ['data', 'save', 'dialogs', 'filter', 'buttons', 'styles', 'panel', 'init']) h.load(`enhanced/hiddencontent/hidden-content-${name}.js`);
  h.JE.initializeHiddenContent();
  const hidden = () => [...h.document.querySelectorAll('.card.je-hidden')].map(card => card.dataset.id);
  return { ...h, hidden, waited, change, turn(value) { h.JE.pluginConfig.HiddenContentEnabled = value; change({ config: ['HiddenContentEnabled'] }); } };
}

test('switched off, everything is shown again and the other features see no list; switched on, it hides at once', t => {
  const h = setup(t);
  assert.deepEqual(h.hidden(), [GONE]);
  h.turn(false);
  assert.deepEqual(h.hidden(), []);
  assert.equal(h.JE.hiddenContent, undefined);
  assert.equal(h.document.querySelector('.je-hide-btn'), null);
  h.turn(true);
  assert.deepEqual(h.hidden(), [GONE]);
  assert.equal(h.JE.hiddenContent.getHiddenCount(), 1);
});

for (const [known, stored] of [['what the server can still read of it', null], ['the list from before', list(GONE)]]) {
  test(`switched off and on again while the stored list is damaged, ${known} goes on hiding and is not taken for a good list`, async t => {
    const h = setup(t, { stored, read: () => { throw { status: 500, json: async () => ({ damaged: true, readable: list(GONE) }) }; } });
    await h.JE.hiddenContent.refresh();
    h.turn(false);
    h.turn(true);
    const { isDamaged, isLoadOk } = h.JE.internals.hiddenContent;
    assert.deepEqual([isDamaged(), isLoadOk(), h.hidden()], [true, false, [GONE]]);
  });
}

test('another language: the Hide buttons on the cards say it in that one', t => {
  const h = setup(t, { stored: { items: {}, settings: { showButtonLibrary: true } } });
  const says = () => [...h.document.querySelectorAll('.je-hide-btn')].map(button => button.title);
  const before = says();
  assert.ok(before.length > 0);
  h.JE.t = key => `de:${key}`;
  h.change({ words: true });
  assert.deepEqual(says(), before.map(() => 'de:hidden_content_hide_button'));
  h.turn(false);
  h.change({ words: true });
  assert.deepEqual(says(), []);
});

test('the list changed on another device: the page hides and shows what it says now', t => {
  const h = setup(t);
  h.change({ documents: ['hiddenContent'], stored: { hiddenContent: list(SHOWN) } });
  assert.deepEqual(h.hidden(), [SHOWN]);
  assert.deepEqual(plain(h.JE.hiddenContent.getAllHiddenItems()).map(item => item.itemId), [SHOWN]);
});

test('a title hidden here and not saved yet stays hidden when the list arrives from elsewhere', t => {
  const h = setup(t, { stored: list() });
  h.JE.hiddenContent.hideItem(entry(GONE));
  h.change({ documents: ['hiddenContent'], stored: { hiddenContent: list(SHOWN) } });
  assert.deepEqual(h.hidden(), [GONE, SHOWN]);
});

test('a list the server could not read changes nothing', t => {
  const h = setup(t);
  h.change({ documents: ['hiddenContent'], stored: { hiddenContent: null } });
  assert.deepEqual(h.hidden(), [GONE]);
});

test('after a change of the Spoiler Guard the list has the names the guard allows; without an episode in it nothing is asked', async t => {
  const settle = () => new Promise(resolve => { setImmediate(resolve); });
  const episodes = name => ({ items: { [GONE]: { ...entry(GONE), type: 'Episode', name } }, settings: {} });
  let asked = 0;
  const h = setup(t, { stored: episodes('Who did it'), read: () => { asked++; return episodes('Season 1, Episode 2'); } });
  const change = async () => { h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed')); await settle(); };
  await change();
  assert.deepEqual([plain(h.JE.hiddenContent.getAllHiddenItems()).map(item => item.name), asked], [['Season 1, Episode 2'], 1]);
  assert.deepEqual(h.hidden(), [GONE]);
  h.turn(false);
  await change();
  assert.equal(asked, 1, 'switched off');
  const films = setup(t, { read: () => { asked++; return list(GONE); } });
  films.window.dispatchEvent(new films.window.CustomEvent('je:spoiler-state-changed')); await settle();
  assert.equal(asked, 1);
});

// A film of the library has its picture from Jellyfin, under an address the guard makes new.
for (const [title, change] of [['a film with a poster of its own', { posterPath: '/a.jpg' }], ['a film that is not in the library', { itemId: '', tmdbId: '900' }], ['a season', { type: 'Season' }]]) {
  test(`after a change of the Spoiler Guard the list is asked for again when it has ${title}`, async t => {
    let asked = 0;
    const films = posterPath => ({ items: { [GONE]: { ...entry(GONE), posterPath: '', ...change, ...posterPath } }, settings: {} });
    const h = setup(t, { stored: films(), read: () => { asked++; return films({ posterPath: '' }); } });
    h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed')); await new Promise(resolve => { setImmediate(resolve); });
    assert.deepEqual([asked, h.JE.hiddenContent.getAllHiddenItems()[0].posterPath], [1, '']);
  });
}

// The management window, open while the list changes elsewhere.
const shown = h => [...h.document.querySelectorAll('.je-hidden-management-overlay .je-hidden-item-name')].map(link => link.textContent);

test('an open management window names an episode as the guard allows as soon as the list does, with its picture anew', async t => {
  const settle = () => new Promise(resolve => { setImmediate(resolve); });
  const episodes = name => ({ items: { [GONE]: { ...entry(GONE), type: 'Episode', name } }, settings: {} });
  const h = setup(t, { stored: episodes('Who did it'), read: () => episodes('Season 1, Episode 2') });
  h.JE.hiddenContent.showManagementPanel();
  const picture = () => h.document.querySelector('.je-hidden-management-overlay img').src;
  assert.deepEqual([shown(h), /_sbcb=/.test(picture())], [['Who did it'], false]);
  h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed')); await settle();
  assert.deepEqual(plain(h.JE.hiddenContent.getAllHiddenItems()).map(item => item.name), ['Season 1, Episode 2'], 'the list has the safe name');
  assert.deepEqual(shown(h), ['Season 1, Episode 2'], 'the open window');
  assert.match(picture(), /_sbcb=\d/, 'the browser may still have the picture from before the change');
});

test('an open management window follows the list, and the focus stays on its entry or on the one in its place', t => {
  const [first, second, third] = [GONE, SHOWN, 'c'.repeat(32)], h = setup(t, { stored: list(first, second, third) });
  const elsewhere = (...ids) => { h.change({ documents: ['hiddenContent'], stored: { hiddenContent: list(...ids) } }); };
  const focused = () => { const { activeElement: at } = h.document; return [at.closest('.je-hidden-item-card')?.dataset.itemId, at.className]; };
  h.JE.hiddenContent.showManagementPanel();
  h.document.querySelector(`.je-hidden-item-card[data-item-id="${second}"] .je-hidden-item-name`).focus();
  elsewhere(second, third);
  assert.deepEqual([shown(h), h.document.querySelector('.je-hidden-management-header h2').textContent, focused()], [[second, third], 'hidden_content_manage_title (2)', [second, 'je-hidden-item-name']]);
  elsewhere(third);
  assert.deepEqual([shown(h), focused()], [[third], [third, 'je-hidden-item-unhide']]);
  const search = h.document.querySelector('.je-hidden-management-search');
  search.focus();
  elsewhere(first, third);
  assert.deepEqual([shown(h), h.document.activeElement === search], [[first, third], true], 'a search goes on');
  h.document.querySelector(`.je-hidden-item-card[data-item-id="${first}"] .je-hidden-item-unhide`).click();
  assert.deepEqual(shown(h), [third]);
});

test('a management window that is closed no longer follows the list', t => {
  const h = setup(t), heard = new Set(), { addEventListener, removeEventListener } = h.window;
  const watch = (target, note) => function (type, listener, ...rest) { if (type === 'je-hidden-content-changed') note(listener); target.call(this, type, listener, ...rest); };
  h.window.addEventListener = watch(addEventListener, listener => heard.add(listener));
  h.window.removeEventListener = watch(removeEventListener, listener => heard.delete(listener));
  h.JE.hiddenContent.showManagementPanel();
  assert.equal(heard.size, 1);
  h.document.querySelector('.je-hidden-management-close').click();
  assert.equal(heard.size, 0);
});
