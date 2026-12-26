// The triggers of the content warnings: their list opens complete, a search in it draws nothing anew, and what is picked shows before it is saved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred, plain } from '../../helpers/harness.mjs';
import { settle } from '../../helpers/runtime/clock.mjs';

const TRIGGERS = [[1, 'dog dies', 'Animals'], [2, 'spiders', 'Animals'], [3, 'clowns', 'People']].map(([Id, Name, Category]) => ({ Id, Name, Category, Group: 'Content' }));
const flush = () => settle(12);

async function page(t, { triggers = async () => ({ Triggers: [1] }), topics = async () => ({ Topics: TRIGGERS }), warnings = async () => {}, save = async () => {} } = {}) {
  let show, epoch = 0;
  const asked = [], reads = [], posts = [], toasts = [], users = [];
  const h = createHarness({
    url: 'http://jellyfin.test/web/index.html#!/details?id=one', html: '<div id="itemDetailPage"><div class="tagline"></div></div>',
    apiClient: { ajax: async ({ url }) => { reads.push(url); return triggers(); } },
    JE: {
      pluginConfig: { DoesTheDogDieEnabled: true }, t: (key, params) => params ? `${key}:${JSON.stringify(params)}` : key, toast: words => { toasts.push(words); },
      session: { getEpoch: () => epoch, isCurrent: then => then === epoch, onUserChange: (_name, fn) => { users.push(fn); } },
      saveUserSettings: async (_file, document) => { posts.push(plain(document.Triggers)); await save(); },
      helpers: { onViewPage: fn => { show = fn; return () => {}; }, getItemCached: async () => ({ Id: 'one', Type: 'Movie', ProviderIds: { Tmdb: '7' } }) },
      core: { ui: { skeletonGridHtml: () => '<div class="je-skeleton-grid"></div>' }, api: { manager: { clearCacheMatching() {} },
        plugin: async path => { asked.push(path); if (path !== '/ddd/topics') await warnings(); return path === '/ddd/topics' ? topics() : { Found: true, Confirmed: true, ItemId: 3, Topics: [{ Id: 1, Name: 'dog dies', Yes: 9, No: 1 }, { Id: 2, Name: 'spiders', Yes: 8, No: 2 }] }; } } },
    },
  });
  t.after(() => h.close());
  h.load('others/doesthedogdie.js'); h.JE.initializeDoesTheDogDieScript();
  show(null, h.document.getElementById('itemDetailPage'), h.window.location.hash); await settle(300);
  const all = selector => [...h.document.querySelectorAll(selector)], gear = () => h.document.querySelector('.je-ddd-gear');
  return {
    ...h, all, gear, asked, reads, posts, toasts,
    async visit(id) { h.window.location.hash = `#!/details?id=${id}`; show(null, h.document.getElementById('itemDetailPage'), h.window.location.hash); await flush(); },
    rows: () => all('.je-ddd-row').filter(row => !row.hidden).map(row => row.textContent),
    chips: () => all('.je-ddd-chip b').map(name => name.textContent),
    pick(...ids) { for (const box of all('.je-ddd-row input')) { const on = ids.includes(TRIGGERS.find(({ Name }) => box.parentElement.textContent.toLowerCase() === Name).Id); if (box.checked !== on) { box.checked = on; box.dispatchEvent(new h.window.Event('change')); } } },
    save() { h.document.querySelector('.je-ddd-save').click(); },
    signIn() { epoch++; for (const fn of users) fn(); },
  };
}

test('the list of triggers is asked for on the way to the button, once, and opens complete', async t => {
  const h = await page(t);
  h.gear().dispatchEvent(new h.window.Event('pointerenter')); await flush();
  h.gear().dispatchEvent(new h.window.Event('pointerenter')); h.gear().focus();
  h.gear().click(); for (let i = 0; i < 20; i++) await null;
  assert.deepEqual(h.rows(), ['Dog dies', 'Spiders', 'Clowns']);
  await flush();
  assert.equal(h.asked.filter(path => path === '/ddd/topics').length, 1); assert.equal(h.reads.length, 1);
});

test('a search in the list hides rows and their headings, and draws none anew', async t => {
  const h = await page(t);
  h.gear().click(); await flush();
  const before = h.all('.je-ddd-row'), search = h.document.querySelector('.je-ddd-box input[type=text]');
  const type = text => { search.value = text; search.dispatchEvent(new h.window.Event('input')); };
  type('clo');
  assert.deepEqual(h.rows(), ['Clowns']); assert.deepEqual(h.all('.je-ddd-group').filter(heading => !heading.hidden).map(heading => heading.textContent), ['Content / People']);
  type('');
  assert.deepEqual(h.rows().length, 3); assert.ok(h.all('.je-ddd-row').every((row, i) => row === before[i]));
});

test('what is picked shows in the press, with the focus on the button; the server hears of it after', async t => {
  const answer = deferred(), h = await page(t, { save: () => answer.promise });
  h.gear().focus(); h.gear().click(); await flush();
  h.pick(2); h.save();
  assert.equal(h.document.querySelector('.je-ddd-modal'), null); assert.deepEqual(h.chips(), ['Spiders']);
  assert.equal(h.document.activeElement, h.gear());
  await flush(); assert.deepEqual(h.posts, [[2]]);
  // Another choice while that is on its way: the picker has the first one, and only what is chosen last is sent.
  h.gear().click(); await flush(); assert.deepEqual(h.all('.je-ddd-row input').map(box => box.checked), [false, true, false]);
  h.pick(1, 2); h.save(); assert.deepEqual(h.chips(), ['Dog dies', 'Spiders']);
  h.gear().click(); await flush(); h.pick(1); h.save();
  answer.resolve(); await flush();
  assert.deepEqual(h.posts, [[2], [1]]); assert.deepEqual(h.chips(), ['Dog dies']);
});

test('picks the server refuses go away again, are said, and are in the picker the next time', async t => {
  const h = await page(t, { save: async () => { throw new Error('no'); } });
  h.gear().click(); await flush(); h.pick(2); h.save(); await flush();
  assert.deepEqual(h.chips(), ['Dog dies']); assert.deepEqual(h.toasts, ['Could not save your choices. Try again.']);
  h.gear().click(); await flush(); assert.deepEqual(h.all('.je-ddd-row input').map(box => box.checked), [false, true, false]);
  h.all('.je-ddd-btns button')[0].click(); h.gear().click(); await flush();
  assert.deepEqual(h.all('.je-ddd-row input').map(box => box.checked), [true, false, false], 'cancelled: they are gone');
});

test('picks saved while the next title is on its way count for that one', async t => {
  const saved = deferred(), slow = deferred();
  let gate = null;
  const h = await page(t, { save: () => saved.promise, warnings: async () => { await gate; } });
  h.gear().click(); await flush(); h.pick(2); h.save();
  gate = slow.promise; await h.visit('two');
  saved.resolve(); await flush(); slow.resolve(); await settle(300);
  assert.deepEqual(h.chips(), ['Spiders']);
});

test('nothing of the picks of the user before is shown, sent or said once somebody else has signed in', async t => {
  const answer = deferred(), h = await page(t, { save: () => answer.promise });
  h.gear().click(); await flush(); h.pick(2); h.save(); await flush();
  h.gear().click(); await flush(); h.pick(3); h.save();
  h.signIn(); answer.reject(new Error('no')); await flush();
  assert.deepEqual(h.posts, [[2]]); assert.deepEqual(h.toasts, []);
});

test('the button that shows the other triggers keeps the focus, and the gear gets it when there are no others any more', async t => {
  const answer = deferred(), h = await page(t, { triggers: async () => ({ Triggers: [1, 2] }), save: () => answer.promise }), more = () => h.document.querySelector('.je-ddd-more');
  assert.equal(more(), null);
  h.gear().click(); await flush(); h.pick(1); h.save();
  for (const chips of [2, 1]) {
    more().focus(); more().click();
    assert.equal(h.chips().length, chips); assert.equal(h.document.activeElement, more());
  }
  answer.reject(new Error('no')); await flush();
  assert.equal(more(), null, 'the picks of before are back'); assert.equal(h.document.activeElement, h.gear());
});

test('the picks do not wait for the warnings of the title', async t => {
  const triggers = deferred(), h = await page(t, { triggers: () => triggers.promise });
  assert.equal(h.reads.length, 1); assert.deepEqual(h.asked, ['/ddd/movie/7']);
  triggers.resolve({ Triggers: [1] }); await flush();
  assert.deepEqual(h.chips(), ['Dog dies']);
});
