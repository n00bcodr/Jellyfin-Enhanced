// The admin Media Tags tab's account identity over Jellyfin's real ApiClient, whose getUrl('') throws
// ("Url name cannot be empty"). Opening the tab reads the configuration once and draws the page, and a
// whole-page write held by the tab (holdSaves) still runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { sharedAdminPage, BASE } from '../../../helpers/admin-tags-page.mjs';
import { advance } from '../../../helpers/runtime/clock.mjs';

const { boot } = sharedAdminPage({ sections: ['layout-display'] });

/** Jellyfin's ApiClient.getUrl: an empty URL name throws. */
const strictGetUrl = (path, query) => {
  if (!path) throw new Error('Url name cannot be empty');
  return `http://jellyfin.test/${path.replace(/^\//, '')}${query ? `?${new URLSearchParams(query)}` : ''}`;
};

test('activating the Media Tags tab makes exactly one configuration request and builds the page', async (t) => {
  let reads = 0;
  const h = boot(t, {
    server: structuredClone(BASE),
    apiClient: {
      getUrl: strictGetUrl,
      // Past a handful of reads the answer never comes, so a read loop cannot spin forever.
      getPluginConfiguration: async () => (++reads > 5 ? new Promise(() => {}) : structuredClone(BASE)),
    },
  });
  h.document.body.innerHTML = '<div data-role="page" id="cfg"><div id="media-tags"><div class="je-tag-admin"><p class="je-ta-wait">Loading Media Tags settings…</p></div></div></div>';
  const page = h.document.getElementById('cfg');
  const ctx = await Promise.race([h.A.activate(page), new Promise((r) => setTimeout(() => r('timeout'), 2000))]);
  if (ctx && ctx !== 'timeout') h.cleanup.push(() => ctx.dispose());
  for (let i = 0; i < 20; i++) await h.settle();
  assert.equal(reads, 1, 'one configuration request');
  assert.ok(h.document.querySelector('.je-ta-tabs'), 'the page was built');
  assert.equal(h.document.querySelector('.je-ta-wait'), null, 'no longer loading');
});

test('holdSaves(fn) runs fn once the tab is loaded, over Jellyfin\'s strict getUrl', async (t) => {
  const h = boot(t, { server: structuredClone(BASE), apiClient: { getUrl: strictGetUrl } });
  let ran = false;
  const result = await h.A.holdSaves(async () => { ran = true; return 'written'; });
  assert.equal(ran, true, 'the held write ran');
  assert.equal(result, 'written');
});

/** A mounted tab whose ApiClient can fail to say who is signed in, or say someone else is. */
async function mounted(t, options = {}) {
  const who = { user: 'admin-a', unreadable: false };
  const h = boot(t, {
    server: structuredClone(BASE), ...options,
    apiClient: { getUrl: strictGetUrl, getCurrentUserId: () => { if (who.unreadable) throw new Error('torn down'); return who.user; } },
  });
  h.window.console.error = () => {};
  h.document.body.innerHTML = '<div data-role="page" id="cfg"><div id="media-tags"><div class="je-tag-admin"></div></div></div>';
  const ctx = await h.A.activate(h.document.getElementById('cfg'));
  h.cleanup.push(() => ctx.dispose());
  return { ...h, who, ctx, state: () => h.A.pendingState(), hideOnHover: () => h.document.querySelector('#tagsHideOnHover') };
}

test('one failed read of who is signed in keeps an edit, sends nothing, and the edit saves once it reads again', async (t) => {
  const h = await mounted(t);
  h.change(h.hideOnHover(), true);
  h.who.unreadable = true;
  assert.equal(await h.ctx.flush(), false, 'nothing is sent for no one');
  await advance(5000);
  assert.deepEqual(h.patches, []);
  assert.equal(h.state().state, 'error', 'the page says it is not saved');
  assert.deepEqual([...h.state().fields], ['TagsHideOnHover']);
  assert.equal(h.hideOnHover().checked, true, 'the view stays');
  h.who.unreadable = false;
  assert.equal(await h.ctx.flush(), true);
  assert.deepEqual(h.patches.map((p) => p.Changes), [{ TagsHideOnHover: true }]);
});

test('an answer that arrives while who is signed in cannot be read still counts for the save it answers', async (t) => {
  let answer;
  const h = await mounted(t, { patch: (body) => new Promise((resolve) => { answer = () => resolve({ values: body.Changes }); }) });
  h.change(h.hideOnHover(), true);
  const saving = h.ctx.flush();
  await h.settle();
  h.who.unreadable = true;
  answer();
  await saving;
  h.who.unreadable = false;
  assert.equal(h.state().state, 'saved');
  assert.deepEqual([...h.state().fields], []);
});

test('another administrator found after a failed read never gets the first one\'s edits', async (t) => {
  const h = await mounted(t);
  h.change(h.hideOnHover(), true);
  h.who.unreadable = true;
  await h.ctx.flush();
  Object.assign(h.who, { user: 'admin-b', unreadable: false });
  assert.equal(await h.ctx.flush(), false);
  await advance(5000);
  assert.deepEqual(h.patches, []);
  assert.deepEqual([...h.state().fields], []);
  assert.equal(h.hideOnHover(), null, 'the view goes with the session');
});

test('shown again while who is signed in cannot be read: the load error, and Retry brings the edit back', async (t) => {
  const h = await mounted(t);
  h.change(h.hideOnHover(), true);
  h.who.unreadable = true;
  assert.equal(await h.A.activate(h.document.getElementById('cfg')), null);
  assert.equal(h.hideOnHover(), null);
  h.who.unreadable = false;
  h.document.querySelector('[data-je-reload]').click();
  for (let i = 0; i < 10; i++) await h.settle();
  assert.equal(h.hideOnHover().checked, true);
  h.cleanup.push(() => h.A.current()?.dispose());
});
