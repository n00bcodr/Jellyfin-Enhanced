import test from 'node:test';
import assert from 'node:assert/strict';
import { deferred } from '../helpers/harness.mjs';
import { advance, settle } from '../helpers/runtime/clock.mjs';
import { requestDialogs } from '../helpers/seerr-dialogs.mjs';

// The series and collection dialogs are on the page with the press; what Seerr has to say takes the place of the stand-in.

const DETAILS = { season: 'fetchTvShowDetails', collection: 'fetchCollectionDetails' };
const ANSWER = {
  season: { seasons: [{ seasonNumber: 1, name: 'Season 1', episodeCount: 8, airDate: '2020-01-01' }], externalIds: { tvdbId: 1 } },
  collection: { parts: [{ id: 2, title: 'Two' }] },
};
const CONTENT = { season: '.jellyseerr-season-item', collection: '.jellyseerr-collection-movie-row' };

/** Holds the details of a `kind` dialog until the test answers, and writes down what is asked for. */
function waiting(t, kind) {
  const h = requestDialogs(t);
  const details = deferred(), asked = [];
  h.api[DETAILS[kind]] = () => { asked.push('details'); return details.promise; };
  h.api.fetchRequestSettings = async () => { asked.push('settings'); return { partialRequestsEnabled: true, enableSpecialEpisodes: false }; };
  const options = h.api.fetchAdvancedRequestData;
  h.api.fetchAdvancedRequestData = type => { asked.push('options'); return options(type); };
  return Object.assign(h, { details, asked });
}

for (const kind of ['season', 'collection']) {
  test(`a ${kind} dialog is there with the press, asks for everything together, and is filled in place`, async t => {
    const h = waiting(t, kind);
    const entries = h.window.history.length;
    const opening = h.open[kind]();
    // Before any answer: the title, a way out, and nothing to submit.
    assert.equal(h.dialogs().length, 1);
    const [standIn] = h.dialogs();
    assert.equal(standIn.getAttribute('aria-busy'), 'true');
    assert.match(standIn.textContent, kind === 'season' ? /Show/ : /Saga/);
    assert.equal(standIn.querySelector('.jellyseerr-modal-button-primary').disabled, true);
    assert.deepEqual([...h.asked].sort(), kind === 'season' ? ['details', 'options', 'settings'] : ['details', 'options']);
    await advance(50);
    assert.equal(h.document.activeElement, standIn);
    h.details.resolve(ANSWER[kind]);
    await settle();
    // The movies or seasons do not wait for the server options.
    assert.equal(h.dialogs().length, 1);
    const [dialog] = h.dialogs();
    assert.equal(dialog.getAttribute('aria-busy'), null);
    assert.ok(dialog.querySelector(CONTENT[kind]));
    assert.ok(dialog.classList.contains('show'), 'no second entrance');
    assert.ok(dialog.contains(h.document.activeElement));
    assert.equal(h.window.history.length - entries, 1, 'one history entry for both');
    h.options[0].resolve({ servers: [], users: [{ id: 1, displayName: 'Somebody' }], currentUserId: 1 });
    await opening; await settle();
    assert.match(dialog.innerHTML, /Somebody/);
    // Cancel goes back over the one entry.
    let back = 0;
    h.window.history.back = () => { back++; };
    dialog.querySelector('.jellyseerr-modal-button-secondary').click();
    await advance(1000);
    assert.equal(back, 1);
    assert.equal(h.dialogs().length, 0);
    assert.equal(h.document.body.classList.contains('jellyseerr-modal-is-open'), false);
  });

  test(`a ${kind} dialog closed while it loads stays closed and says nothing`, async t => {
    for (const how of ['answer', 'failure']) {
      const h = waiting(t, kind);
      h.window.history.back = () => {};
      const opening = h.open[kind]();
      await advance(50);
      h.dialogs()[0].querySelector('.jellyseerr-modal-button-secondary').click();
      if (how === 'answer') h.details.resolve(ANSWER[kind]); else h.details.reject(new Error('down'));
      h.options[0].reject(new Error('down'));
      await opening; await advance(1000);
      assert.equal(h.dialogs().length, 0, how);
      assert.deepEqual(h.toasts, [], how);
    }
  });

  test(`a ${kind} dialog whose details fail says so and goes`, async t => {
    const h = waiting(t, kind);
    let back = 0;
    h.window.history.back = () => { back++; };
    const opening = h.open[kind]();
    await advance(50);
    h.details.reject(new Error('down'));
    await opening; await advance(1000);
    assert.equal(h.dialogs().length, 0);
    assert.equal(back, 1);
    assert.equal(h.toasts.length, 1);
  });

  test(`a ${kind} dialog still loading goes with its user`, async t => {
    const h = waiting(t, kind);
    const opening = h.open[kind]();
    await advance(50);
    h.signIn('viewer');
    assert.equal(h.dialogs().length, 0);
    h.details.resolve(ANSWER[kind]);
    await opening; await advance(1000);
    assert.equal(h.dialogs().length, 0);
    assert.deepEqual(h.toasts, []);
  });
}
