import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../helpers/harness.mjs';
import { advance, settle } from '../helpers/runtime/clock.mjs';
import { moreInfoHarness } from '../helpers/seerr-details.mjs';
import { requestDialogs } from '../helpers/seerr-dialogs.mjs';

// Regressions of the Seerr dialogs over real jsdom history (no stubbed history.back).

/** jsdom queues a history traversal and its popstate on window timers, which the harness clock holds: run them. */
function traverse(h) {
  let pops = 0;
  const count = () => pops++;
  h.window.addEventListener('popstate', count);
  for (let i = 0; i < 4 && !pops; i++) h.clock.run(0);
  h.window.removeEventListener('popstate', count);
  assert.equal(pops, 1, 'one popstate delivered');
}

test('BUG-018: Escape on a dialog above More Info closes only that dialog; Back then closes More Info', async t => {
  const h = moreInfoHarness(t);
  h.load('jellyseerr/modal.js');
  await h.P.open(1, 'movie');
  const moreInfo = h.modal;
  const dialog = h.JE.jellyseerrModal.create({ title: 'Report', subtitle: '', bodyHtml: '', onSave() {} });
  dialog.show();
  h.document.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  traverse(h);
  assert.equal(dialog.modalElement.getAttribute('aria-hidden'), 'true');
  assert.equal(moreInfo._isClosing, undefined, 'the dialog\'s own history.back() must not close More Info');
  assert.equal(h.modal, moreInfo);

  h.window.history.back();
  traverse(h);
  assert.equal(moreInfo._isClosing, true);
});

test('over a page of JE\'s at its own address a phone\'s Back closes the dialog, then More Info below it', async t => {
  const h = moreInfoHarness(t);
  h.load('jellyseerr/modal.js');
  // As interceptNavigation does (features/shared/standalone-page.ts): Hidden Content, Requests, Calendar and Bookmarks keep
  // the step to themselves and tell it.
  h.window.addEventListener('popstate', event => {
    event.stopImmediatePropagation();
    h.window.dispatchEvent(new h.window.PopStateEvent('je:popstate', { state: event.state }));
  }, true);
  const back = () => { h.window.history.back(); h.clock.run(0); h.clock.run(0); };
  const closed = dialog => dialog.modalElement.getAttribute('aria-hidden') === 'true';
  const open = () => { const dialog = h.JE.jellyseerrModal.create({ title: 'Report', subtitle: '', bodyHtml: '', onSave() {} }); dialog.show(); return dialog; };
  await h.P.open(1, 'movie');
  const moreInfo = h.modal, first = open(), second = open();
  back();
  assert.deepEqual([closed(second), closed(first), !!moreInfo._isClosing], [true, false, false], 'only the one on top');
  first.close(); h.clock.run(0); h.clock.run(0);
  assert.deepEqual([closed(first), !!moreInfo._isClosing], [true, false], 'its own button takes its own step back, not the one below');
  back();
  assert.equal(moreInfo._isClosing, true);
});

test('BUG-017: a dialog reopened during the exit animation owns its ids, and its label targets its own select', async t => {
  const h = createHarness({ JE: { t: key => key, core: { ui: { isTvLayout: () => false } } } });
  t.after(() => h.close());
  h.load('jellyseerr/modal.js');
  const bodyHtml = '<label for="season">Season</label><select id="season"><option value="1">1</option></select>';
  const open = () => { const dialog = h.JE.jellyseerrModal.create({ title: 'T', subtitle: 'S', bodyHtml, onSave() {} }); dialog.show(); return dialog; };
  const first = open();
  first.close();
  // Still inside the 300 ms exit animation.
  assert.equal(first.modalElement.isConnected, true);
  const second = open();
  const visible = second.modalElement.querySelector('select');
  assert.deepEqual([...h.document.querySelectorAll('#season')], [visible]);
  assert.deepEqual([...h.document.querySelectorAll('#jellyseerr-modal-title')], [second.modalElement.querySelector('.jellyseerr-season-title')]);
  for (const label of h.document.querySelectorAll('label')) assert.ok(label.control === null || label.control === visible, 'no label targets the closing select');
  assert.equal(h.document.querySelector('label[for="season"]').control, visible);
  assert.equal(second.modalElement.getAttribute('role'), 'dialog');
  assert.equal(second.modalElement.getAttribute('aria-labelledby'), 'jellyseerr-modal-title', 'the dialog is announced with its title');
});

for (const kind of ['movie', 'season', 'collection']) {
  test(`another user signing in takes an open ${kind} dialog off the page at once`, async t => {
    const h = requestDialogs(t);
    const opening = h.open[kind]();
    await settle();
    // An administrator's options name every Seerr user.
    h.options[0].resolve({ servers: [], users: [{ id: 1, displayName: 'Private Person' }], currentUserId: 1 });
    await opening; await advance(1000);
    assert.equal(h.dialogs().length, 1);
    assert.match(h.dialogs()[0].innerHTML, /Private Person/);
    const entries = h.window.history.length;
    let pops = 0;
    h.window.addEventListener('popstate', () => pops++);
    h.signIn('viewer');
    assert.equal(h.dialogs().length, 0, 'not even for the exit animation');
    assert.equal(h.document.body.classList.contains('jellyseerr-modal-is-open'), false);
    await advance(60000);
    assert.equal(pops, 0, 'the sign-in navigates by itself: the dialog does not go back under it');
    assert.equal(h.window.history.length, entries);
    // The next user's own dialog opens as always.
    void h.open[kind](); await settle();
    h.options[1].resolve({ servers: [], users: [], currentUserId: 5 });
    await settle(); await advance(1000);
    assert.equal(h.dialogs().length, 1);
    assert.doesNotMatch(h.dialogs()[0].innerHTML, /Private Person/);
  });

  test(`server options of a ${kind} dialog that fail after another user signed in tell that user nothing`, async t => {
    const h = requestDialogs(t);
    h.allowConsoleError(/Failed to load/);
    const opening = h.open[kind]();
    await settle();
    h.signIn('viewer');
    h.options[0].reject(new Error('gone'));
    await opening; await settle();
    assert.deepEqual(h.toasts, []);
    assert.equal(h.dialogs().length, 0);
  });
}

for (const answer of ['resolve', 'reject']) {
  test(`a collection dialog still loading its movies gives way to a dialog asked for since (${answer})`, async t => {
    const h = requestDialogs(t);
    const movies = deferred();
    h.api.fetchCollectionDetails = () => movies.promise;
    const collection = h.open.collection();
    await settle();
    void h.open.movie();
    if (answer === 'resolve') movies.resolve({ parts: [{ id: 2, title: 'Two' }] }); else movies.reject(new Error('unavailable'));
    await collection; await advance(1000);
    assert.equal(h.dialogs().length, 1, 'the movie dialog stays alone');
    assert.equal(h.document.querySelector('.jellyseerr-collection-list'), null);
    assert.deepEqual(h.toasts, []);
  });
}

test('a season dialog asked for by the former user reads no details as the next one', async t => {
  const h = requestDialogs(t);
  const settings = deferred();
  let reads = 0;
  h.api.fetchRequestSettings = () => settings.promise;
  h.api.fetchTvShowDetails = async () => { reads++; return null; };
  const opening = h.open.season();
  const asFormer = reads;
  h.signIn('viewer');
  settings.resolve({ partialRequestsEnabled: false, enableSpecialEpisodes: false });
  await opening;
  assert.equal(reads, asFormer);
  assert.equal(h.dialogs().length, 0);
  assert.deepEqual(h.toasts, []);
});

test('another user signing in closes the 4K menu and the download popover', t => {
  const h = requestDialogs(t);
  const group = h.document.createElement('div'); h.document.body.append(group);
  h.JE.internals.jellyseerrUi.show4KPopup(group, { id: 7, mediaType: 'movie', mediaInfo: null });
  const button = h.document.createElement('button'); h.document.body.append(button);
  h.JE.internals.jellyseerrUi.addDownloadProgressHover(button, { id: 7, mediaType: 'movie', mediaInfo: { downloadStatus: [{ title: 'Private Film', size: 10, sizeLeft: 5, status: 'downloading' }] } });
  button.dispatchEvent(new h.window.Event('mouseenter'));
  h.ui.toggleHoverPopoverLock(true);
  assert.ok(h.document.querySelector('.jellyseerr-4k-popup'));
  assert.match(h.document.querySelector('.jellyseerr-hover-popover.show').textContent, /Private Film/);
  h.signIn('viewer');
  assert.equal(h.document.querySelector('.jellyseerr-4k-popup'), null);
  assert.equal(h.document.querySelector('.jellyseerr-hover-popover.show'), null);
  assert.doesNotMatch(h.document.body.textContent, /Private Film/);
});
