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
