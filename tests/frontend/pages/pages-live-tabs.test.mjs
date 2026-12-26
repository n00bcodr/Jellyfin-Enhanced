import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';
import { liveFixture } from '../helpers/live.mjs';
import { people } from '../helpers/on-screen.mjs';
import { settle } from '../helpers/runtime/clock.mjs';

// Catch Up and Leaving Soon as Home tabs, on a Home page that stays open (docs/rewrite/live.md).
const TABS = {
  catchup: { flag: 'CatchUpEnabled', delivery: 'CatchUp', script: 'enhanced/catchup/catchup-custom-tab.js', page: 'catchUpPage', draw: 'renderPage' },
  leavingsoon: { flag: 'LeavingSoonPageEnabled', delivery: 'LeavingSoonPage', script: 'extras/leavingsoon-custom-tab.js', page: 'leavingSoonPage', draw: 'renderForCustomTab' }
};
async function home(t, tab, config) {
  const { flag, delivery, script, page, draw } = TABS[tab], { live, change } = liveFixture(), registered = [], drawn = [], stopped = [];
  const h = createHarness({ url: 'http://jellyfin.test/web/#/home', html: `<main class="is-active"><div class="jellyfinenhanced ${tab}"></div></main>`,
    apiClient: { getCurrentUserId: () => 'u' },
    JE: { live, pluginConfig: { [flag]: true, [`${delivery}UseNativeTab`]: true, ...config }, internals: { catchUp: { deck: { dispose() { stopped.push('deck'); } } } }, t: () => '', session: people().session,
      [page]: { injectStyles() {}, stopPolling() { stopped.push('list'); }, [draw]: child => { drawn.push(child.id); child.textContent = 'page'; } },
      nativeTabs: { register: id => { registered.push(id); } }, helpers: { isActiveTabContainer: element => !!element.closest('.is-active') } } });
  t.after(() => h.close());
  h.load(script);
  await settle();
  return { ...h, drawn, stopped, registered, marker: h.document.querySelector(`.${tab}`), flag, delivery,
    async set(values, more) { Object.assign(h.JE.pluginConfig, values); change({ config: Object.keys(values), ...more }); await settle(); } };
}

for (const tab of Object.keys(TABS)) {
  test(`${tab}: switched off nothing is left on screen or running, and it is drawn again when it is back`, async t => {
    const h = await home(t, tab);
    assert.equal(h.marker.textContent, 'page');
    await h.set({ [h.flag]: false });
    assert.equal(h.marker.childElementCount, 0);
    assert.equal(h.stopped.length, 1);
    await h.set({ [h.flag]: true });
    assert.equal(h.marker.textContent, 'page');
    assert.equal(h.drawn.length, 2);
  });
  test(`${tab}: a page that was off when Jellyfin was opened becomes a tab`, async t => {
    const h = await home(t, tab, { [`${TABS[tab].delivery}UseNativeTab`]: false });
    assert.deepEqual([h.drawn, h.registered], [[], []]);
    await h.set({ [`${h.delivery}UseNativeTab`]: true });
    assert.deepEqual([h.drawn.length, h.registered], [1, [tab]]);
  });
  test(`${tab}: moved between the two kinds of tab, what is on screen is not drawn again; other words draw it anew`, async t => {
    const h = await home(t, tab);
    await h.set({ [`${h.delivery}UseCustomTabs`]: true });
    await h.set({ [`${h.delivery}UseNativeTab`]: false });
    assert.equal(h.drawn.length, 1);
    await h.set({}, { words: true });
    assert.equal(h.drawn.length, 2);
    await h.set({ [`${h.delivery}UseCustomTabs`]: false });
    assert.equal(h.marker.childElementCount, 0);
  });
}
