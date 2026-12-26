import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../../helpers/harness.mjs';
import { liveFixture } from '../../helpers/live.mjs';
import { changesIn, people } from '../../helpers/on-screen.mjs';
import { settle } from '../../helpers/runtime/clock.mjs';

// The Activity tab on a Home page that stays open (docs/rewrite/live.md): the pattern for JE's own pages.
const play = id => ({ ActivityType: 'Watched', UserId: 'u', UserName: 'Pat', Timestamp: Date.now() - 3_600_000, Item: { Id: id, Name: id }, Progress: 0.5 });
const review = id => ({ ActivityType: 'Favorited', UserId: 'u', UserName: 'Pat', Timestamp: Date.now() - 3_600_000, Item: { Id: id, Name: id } });

async function home(t, config = {}) {
  const { live, change } = liveFixture(), registered = [];
  const items = [play('a'), review('b')];
  const h = createHarness({ url: 'http://jellyfin.test/web/#/home', html: '<main class="is-active"><div class="jellyfinenhanced activity"></div></main>',
    apiClient: { getCurrentUserId: () => 'u', getImageUrl: id => `http://jellyfin.test/${id}` },
    JE: { live, pluginConfig: { ActivityFeedEnabled: true, ActivityFeedUseNativeTab: true, ActivityFeedShowWatched: true, ActivityFeedShowFavorited: true, ...config }, t: () => '', session: people().session,
      nativeTabs: { register: id => { registered.push(id); } }, helpers: { isActiveTabContainer: element => !!element.closest('.is-active') },
      core: { ui: { skeletonGridHtml: () => '' }, api: { plugin: async () => ({ items: structuredClone(items) }) } } } });
  t.after(() => h.close());
  h.load('extras/activity-page.js');
  h.load('extras/activity-custom-tab.js');
  await settle();
  const tab = h.document.querySelector('.jellyfinenhanced.activity');
  return { ...h, tab, items, registered, names: () => [...tab.querySelectorAll('.je-activity-section')].filter(section => !section.hidden).flatMap(section => [...section.querySelectorAll('.je-activity-item-name')]).map(name => name.textContent),
    async set(values) { Object.assign(h.JE.pluginConfig, values); change({ config: Object.keys(values) }); await settle(); },
    async answers() { change({ answers: true }); await settle(); } };
}

test('a section the administrator switches off goes, and comes back', async t => {
  const h = await home(t);
  assert.deepEqual(h.names(), ['a', 'b']);
  await h.set({ ActivityFeedShowFavorited: false });
  assert.deepEqual(h.names(), ['a']);
  await h.set({ ActivityFeedShowFavorited: true });
  assert.deepEqual(h.names(), ['a', 'b']);
});

test('somebody whose account is deleted is called a user, and the picker has one entry for all of them', async t => {
  const h = await home(t);
  h.items.push({ ...play('c'), UserId: 'gone', UserName: '' }, { ...review('d'), UserId: 'gone too', UserName: '' });
  await h.answers();
  assert.deepEqual([...h.tab.querySelectorAll('.je-activity-user')].map(name => name.textContent).sort(), ['Pat', 'Pat', 'User', 'User']);
  assert.deepEqual([...h.tab.querySelector('select').options].map(option => option.textContent), ['All users', 'Pat', 'User']);
  const picker = h.tab.querySelector('select');
  picker.value = picker.options[2].value; picker.dispatchEvent(new h.window.Event('change'));
  assert.deepEqual(h.names(), ['c', 'd']);
});

test('the page switched off leaves nothing on screen, and is drawn again when it is back', async t => {
  const h = await home(t);
  await h.set({ ActivityFeedEnabled: false });
  assert.equal(h.tab.childElementCount, 0);
  await h.set({ ActivityFeedEnabled: true });
  assert.deepEqual(h.names(), ['a', 'b']);
});

test('other answers from the server touch only the rows that are different', async t => {
  const h = await home(t);
  const changes = changesIn(h, h.tab);
  await h.answers();
  assert.equal(changes.length, 0, 'the same answer');
  h.items.shift();
  await h.answers();
  assert.deepEqual(h.names(), ['b'], 'an entry this viewer may no longer see is gone');
});
