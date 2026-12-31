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

test('the type filter offers only what the page shows, and is not there for a single type', async t => {
  const h = await home(t, { ActivityFeedShowReviewed: true, ShowUserReviews: true });
  const filter = () => h.tab.querySelector('.je-activity-type-filter'), offered = () => [...filter().options].map(option => option.value);
  assert.deepEqual([offered(), filter().hidden], [['', 'Watched', 'Reviewed', 'Favorited'], false]);
  await h.set({ ActivityFeedShowWatched: false });
  assert.deepEqual([offered(), filter().hidden], [['', 'Reviewed', 'Favorited'], false]);
  await h.set({ ActivityFeedShowReviewed: false });
  assert.equal(filter().hidden, true);
  assert.equal(h.window.getComputedStyle(filter()).display, 'none');
});

test('a chosen type whose section is switched off leaves the others on screen, and is chosen again when it is back', async t => {
  const h = await home(t, { ActivityFeedShowReviewed: true, ShowUserReviews: true });
  const filter = () => h.tab.querySelector('.je-activity-type-filter');
  const choose = value => { filter().value = value; filter().dispatchEvent(new h.window.Event('change')); };
  choose('Watched');
  assert.deepEqual(h.names(), ['a']);
  await h.set({ ActivityFeedShowWatched: false });
  assert.deepEqual([filter().value, h.names()], ['', ['b']]);
  await h.set({ ActivityFeedShowWatched: true });
  assert.deepEqual([filter().value, h.names()], ['Watched', ['a']]);
  // Another choice made meanwhile counts.
  await h.set({ ActivityFeedShowWatched: false });
  choose('Favorited');
  await h.set({ ActivityFeedShowWatched: true });
  assert.deepEqual([filter().value, h.names()], ['Favorited', ['b']]);
});

test('reviews are offered only where people can write them', async t => {
  const h = await home(t, { ActivityFeedShowReviewed: true, ActivityFeedShowFavorited: false });
  const offered = () => [...h.tab.querySelectorAll('.je-activity-type-filter option')].map(option => option.value), sections = () => h.tab.querySelectorAll('.je-activity-section').length;
  assert.deepEqual([offered(), sections()], [['', 'Watched'], 1], 'the server gives none: no choice, and no empty section');
  await h.set({ ShowUserReviews: true });
  assert.deepEqual([offered(), sections()], [['', 'Watched', 'Reviewed'], 2]);
  await h.set({ ShowUserReviews: false, ActivityFeedShowFavorited: true });
  assert.deepEqual([offered(), sections()], [['', 'Watched', 'Favorited'], 2]);
});

test('a chosen person of whom nothing is on the page for a while is chosen again afterwards', async t => {
  const h = await home(t), picker = () => h.tab.querySelector('select');
  const choose = value => { picker().value = value; picker().dispatchEvent(new h.window.Event('change')); };
  h.items.push({ ...play('c'), UserId: 'kim', UserName: 'Kim' }, { ...review('d'), UserId: 'lee', UserName: 'Lee', Timestamp: Date.now() - 7_200_000 }); await h.answers();
  choose('kim');
  assert.deepEqual(h.names(), ['c']);
  const all = h.items.splice(0); h.items.push(...all.filter(item => item.ActivityType !== 'Watched'));
  await h.set({ ActivityFeedShowWatched: false });
  assert.deepEqual([picker().value, h.names()], ['', ['b', 'd']], 'everybody else is shown meanwhile');
  h.items.splice(0, h.items.length, ...all); await h.set({ ActivityFeedShowWatched: true });
  assert.deepEqual([picker().value, h.names()], ['kim', ['c']]);
  // Another choice made meanwhile counts.
  h.items.splice(0, h.items.length, all[0], all[1], all[3]); await h.answers();
  choose('lee');
  h.items.splice(0, h.items.length, ...all); await h.answers();
  assert.deepEqual([picker().value, h.names()], ['lee', ['d']]);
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

// What a guarded title shows here (its reviews, an episode's name) follows the viewer's own watched mark.
test('a guarded title marked watched, or not any more, is brought up to date, and nothing of before is shown when the page comes back', async t => {
  const h = await home(t), marked = async () => { h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-watched-changed')); await settle(); };
  h.items.shift();
  await marked();
  assert.deepEqual(h.names(), ['b'], 'on screen');

  h.window.location.hash = '#/details?id=b'; await settle();
  assert.equal(h.tab.querySelectorAll('.je-activity-item-name').length, 1, 'kept for the way back');
  await marked();
  assert.equal(h.tab.querySelectorAll('.je-activity-item-name').length, 0);
});
