// Avatars on every page that shows them. Counted, not timed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';
import { changesIn } from '../helpers/on-screen.mjs';
import { settle, until } from '../helpers/runtime/clock.mjs';

test('A picture that is there is not loaded again when the page is brought up to date', async t => {
  const h = createHarness({ html: '<img class="je-request-avatar" data-avatar-src="/JellyfinEnhanced/proxy/avatar?path=%2Fa">', JE: {} });
  t.after(() => h.close());
  h.load('enhanced/helpers.js');
  let loads = 0; h.window.fetch = async () => { loads++; return new Response(new Blob(['x'])); };
  h.window.URL.createObjectURL = () => 'blob:face'; h.window.URL.revokeObjectURL = () => {};
  const image = h.document.querySelector('img');
  h.JE.helpers.hydrateAvatarImages(h.document); await until(() => image.src === 'blob:face');
  const changes = changesIn(h, h.document.body);
  h.JE.helpers.clearAvatarObjectUrlCache(); h.JE.helpers.hydrateAvatarImages(h.document); await settle();
  assert.deepEqual([loads, changes.length], [1, 0]);
});

test('A person without a picture is asked for once, not each time the list is drawn', async t => {
  const h = createHarness({ JE: {} }); t.after(() => h.close());
  h.load('enhanced/helpers.js');
  let now = 1e12; h.window.Date.now = () => now;
  let answer = () => new Response('', { status: 404 }), asked = 0;
  h.window.fetch = async () => { asked++; return answer(); };
  h.window.URL.createObjectURL = () => 'blob:face'; h.window.URL.revokeObjectURL = () => {};
  const draw = () => {
    h.document.body.innerHTML = '<img class="je-request-avatar" data-avatar-src="/JellyfinEnhanced/proxy/avatar?path=%2Fb">'.repeat(2);
    h.JE.helpers.hydrateAvatarImages(h.document);
  };
  const shown = () => [...h.document.querySelectorAll('img')].map(image => image.getAttribute('src'));
  for (let i = 0; i < 4; i++) { draw(); await settle(); assert.deepEqual(shown(), [null, null]); }
  assert.equal(asked, 1);
  // A picture added in Seerr is found within minutes.
  answer = () => new Response(new Blob(['x'])); now += 10 * 60 * 1000;
  draw(); await until(() => shown().every(src => src === 'blob:face'));
  assert.equal(asked, 2);
});

test('A picture that could not be asked for is asked for again', async t => {
  const h = createHarness({ JE: {} }); t.after(() => h.close());
  h.load('enhanced/helpers.js');
  let asked = 0; h.window.fetch = async () => { asked++; throw new TypeError('offline'); };
  for (let i = 0; i < 2; i++) assert.equal(await h.JE.helpers.resolveProtectedAvatarUrl('/JellyfinEnhanced/proxy/avatar?path=%2Fc'), '');
  assert.equal(asked, 2);
});

test('A picture from somewhere else is not asked for: its host would learn who looks', async t => {
  const h = createHarness({ JE: {} }); t.after(() => h.close());
  h.load('enhanced/helpers.js');
  let asked = 0; h.window.fetch = async () => { asked++; return new Response(new Blob(['x'])); };
  const { origin } = h.window.location, answer = url => h.JE.helpers.resolveProtectedAvatarUrl(url);
  for (const url of ['https://elsewhere.test/a.png', '//elsewhere.test/a.png', '/\\elsewhere.test/a.png', 'data:image/svg+xml,<svg/>', 'javascript:alert(1)']) assert.equal(await answer(url), '', url);
  for (const url of ['/web/face.png', `${origin}/web/face.png`, 'blob:face']) assert.equal(await answer(url), url);
  assert.equal(asked, 0);
});

test('A picture Seerr could not give is asked for again, and "none" told to the user before hides nobody from the next', async t => {
  const h = createHarness({ JE: {} }); t.after(() => h.close());
  h.load('enhanced/helpers.js');
  const face = '/JellyfinEnhanced/proxy/avatar?path=%2Fd', { helpers } = h.JE;
  let asked = 0, answer = async () => new Response('', { status: 502 });
  h.window.fetch = () => { asked++; return answer(); };
  h.window.URL.createObjectURL = () => 'blob:face'; h.window.URL.revokeObjectURL = () => {};
  for (let i = 0; i < 2; i++) assert.equal(await helpers.resolveProtectedAvatarUrl(face), '');
  assert.equal(asked, 2);
  // The answer to the user before arrives when another has signed in.
  let late; answer = () => new Promise(resolve => { late = resolve; });
  const before = helpers.resolveProtectedAvatarUrl(face); await until(() => late);
  helpers.clearAvatarObjectUrlCache(true);
  late(new Response('', { status: 404 }));
  assert.equal(await before, '');
  answer = async () => new Response(new Blob(['x']));
  let shown; void helpers.resolveProtectedAvatarUrl(face).then(url => { shown = url; });
  await until(() => shown !== undefined);
  assert.equal(shown, 'blob:face');
});
