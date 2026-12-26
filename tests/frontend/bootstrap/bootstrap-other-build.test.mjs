import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHarness, jsRoot } from '../helpers/harness.mjs';

// A page from before an update asks the server for a script (Features/Platform/Services/OtherBuildScript.cs): what it gets
// brings plugin.js of the running build in, which loads the page itself again (page-update.ts) and starts nothing.
const source = readFileSync(resolve(jsRoot, '../Features/Platform/Services/OtherBuildScript.cs'), 'utf8');
const script = source.slice(source.indexOf('"""') + 3, source.lastIndexOf('"""'));
const answer = (key, first) => `${script}("${key}", ${first});`;

const OLD = '12.19.0.0-638000000000000001', NOW = '12.20.0.0-639000000000000002';
const ADDRESS = 'http://jellyfin.test/base/JellyfinEnhanced/script?v=';
const wait = ms => new Promise(done => { setTimeout(done, ms); });

/** A page of build OLD in which 12.19's own code runs: it has a navigation module, and asks for the parts it needs. */
function oldPage(t, { html = '', reloadedFor, scrolled = 0 } = {}) {
  const moved = [], fetched = [];
  const JE = { pluginVersion: '12.19.0.0', core: { navigation: { onNavigate(callback) { moved.push(callback); } } } };
  const h = createHarness({
    html: `<script plugin="Jellyfin Enhanced" version="${OLD}" dev="false" src="${ADDRESS}${OLD}"></script>${html}`, JE,
    // The page goes once this is answered; jsdom cannot, so it never is.
    fetch(address, options) { fetched.push([address, options.cache]); return new Promise(() => {}); },
    expectedConsoleErrors: []
  });
  t.after(() => h.close());
  h.window.HTMLElement.prototype.getClientRects = () => [{}];
  h.window.scrollY = scrolled;
  if (reloadedFor) h.window.sessionStorage.setItem('je-live-build', reloadedFor);
  const added = () => [...h.document.querySelectorAll('script')].map(tag => tag.src).filter(src => src !== ADDRESS + OLD);
  return {
    h, JE, fetched, added,
    /** The answer to a request of this page, and plugin.js, which it brings in. */
    ask() { const before = added().length; h.window.eval(answer(NOW, false)); if (added().length > before) h.load('plugin.js'); },
    navigate() { for (const callback of moved) callback(); },
    get goes() { return fetched.length === 1 && h.window.sessionStorage.getItem('je-live-build') === NOW; }
  };
}

test('a page of the version before asks for a part: it loads itself again at once, and nothing of the new version starts in it', async t => {
  const page = oldPage(t);
  page.ask();
  assert.deepEqual(page.added(), [ADDRESS + NOW]);
  assert.equal(page.goes, true);
  assert.deepEqual(page.fetched, [[ADDRESS + OLD, 'reload']], 'what the browser kept under the old address is replaced');
  assert.equal(page.h.window.JellyfinEnhanced, page.JE);
  assert.deepEqual(Object.keys(page.JE), ['pluginVersion', 'core']);
});

test('a second answer in the same page does nothing more', t => {
  const page = oldPage(t);
  page.ask(); page.ask(); page.ask();
  assert.equal(page.added().length, 1);
  assert.equal(page.fetched.length, 1);
});

for (const [what, options] of [['somebody types', { html: '<input autofocus>' }], ['a page is read further down', { scrolled: 5000 }]]) {
  test(`while ${what} the page stays, and goes with the next page change`, async t => {
    const page = oldPage(t, options);
    page.h.document.querySelector('input')?.focus();
    page.ask();
    await wait(600_000);
    assert.equal(page.fetched.length, 0);
    page.navigate();
    assert.equal(page.goes, true);
  });
}

test('during a film it stays, whatever happens, and goes afterwards', async t => {
  const page = oldPage(t, { html: '<video></video>' });
  page.ask();
  page.navigate();
  assert.equal(page.fetched.length, 0);
  page.h.document.querySelector('video').remove();
  page.navigate();
  assert.equal(page.goes, true);
});

test('what somebody pressed is still on its way: it stays, also on the way to another page, and goes by itself afterwards', async t => {
  const page = oldPage(t);
  let busy = true;
  page.JE.core.answerFirst = { busy: () => busy };
  page.ask();
  page.navigate();
  await wait(20_000);
  assert.equal(page.fetched.length, 0);
  busy = false;
  await wait(1000);
  assert.equal(page.goes, true);
});

test('a page that is read further down when the press ends stays as it is, until the next page change', async t => {
  const page = oldPage(t);
  let busy = true;
  page.JE.core.answerFirst = { busy: () => busy };
  page.ask();
  page.h.window.scrollY = 5000;
  busy = false;
  await wait(600_000);
  assert.equal(page.fetched.length, 0);
  page.navigate();
  assert.equal(page.goes, true);
});

test('pressed while the page is about to go: the press goes first', async t => {
  const page = oldPage(t);
  let busy = false;
  page.JE.core.answerFirst = { busy: () => busy };
  page.ask();
  assert.equal(page.goes, true);
  busy = true;
  await wait(20_000);
  assert.deepEqual(page.h.errors.splice(0), []);
  busy = false;
  await wait(1000);
  // jsdom reports a page that loads itself again as an error.
  assert.match(page.h.errors.splice(0).at(-1).message, /not implemented: navigation/i);
});

test('pressed while the page is about to go: a film started before the press has ended is not cut off', async t => {
  const page = oldPage(t);
  let busy = false;
  page.JE.core.answerFirst = { busy: () => busy };
  page.ask();
  busy = true;
  assert.equal(page.goes, true);
  await wait(5000);
  const film = page.h.document.body.appendChild(page.h.document.createElement('video'));
  busy = false;
  await wait(60_000);
  assert.deepEqual(page.h.errors.splice(0), [], 'the page stays while the film is there');
  film.remove();
  await wait(1000);
  assert.match(page.h.errors.splice(0).at(-1).message, /not implemented: navigation/i);
});

test('a configuration page with something unsaved stays; its filled fields alone do not keep it', async t => {
  for (const unsaved of [true, false]) {
    const page = oldPage(t, { html: '<div id="JellyfinEnhancedPage" data-je-config-page><input id="limit"></div>' });
    page.h.document.querySelector('#limit').value = '20';
    page.h.window.addEventListener('beforeunload', event => { if (unsaved) event.preventDefault(); });
    page.ask();
    assert.equal(page.goes, !unsaved);
  }
});

test('settings pages that know the question of their own are asked with it: Jellyfin is not told that the page ends', async t => {
  for (const unsaved of [true, false]) {
    const page = oldPage(t, { html: '<div id="JellyfinEnhancedPage" data-je-config-page></div>' });
    const { window } = page.h;
    let ended = 0;
    window.addEventListener('beforeunload', () => { ended++; });
    // As client/src/core/unsaved.ts does in a page of a version that knows it.
    window.jeAnswersUnsaved = true;
    window.addEventListener('je:unsaved', event => { if (unsaved) event.preventDefault(); });
    page.ask();
    assert.deepEqual([page.goes, ended], [!unsaved, 0]);
  }
});

test('a page that comes back old does not load itself again for the same build', async t => {
  const page = oldPage(t, { reloadedFor: NOW });
  page.ask();
  page.navigate();
  assert.equal(page.fetched.length, 0);
});

test('a page given out old, in which nothing runs yet, gets the right script tag and starts without loading itself again', t => {
  const { h, fetched } = oldPage(t);
  h.window.eval(answer(NOW, true));
  const tags = [...h.document.querySelectorAll('script[plugin="Jellyfin Enhanced"]')];
  assert.deepEqual(tags.map(tag => [tag.src, tag.getAttribute('version'), tag.getAttribute('dev')]), [[ADDRESS + NOW, NOW, 'false']]);
  h.window.eval(answer(NOW, true));
  assert.equal(h.document.querySelectorAll('script').length, 1, 'never twice');
  assert.equal(h.window.__JE_OTHER_BUILD, undefined);
  assert.equal(fetched.length, 0);
});
