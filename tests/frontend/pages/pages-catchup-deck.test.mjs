// Catch Up deck: which keys it takes, what Rewind puts back on the watchlist, and when it says nothing is left.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';
import { settle } from '../helpers/runtime/clock.mjs';
import { setTimeout as sleep } from 'node:timers/promises';

const film = (id, extra = {}) => ({ Id: id, Name: id, Type: 'Movie', ImageTags: { Primary: 'poster' }, UserData: { Played: false, PlayCount: 0, PlaybackPositionTicks: 0 }, ...extra });
async function deck(t, { jf, dismissed = [], mode = 'Movie', tv = false } = {}) {
  const calls = [], toasts = [], lasted = [];
  const h = createHarness({ html: '<main></main>',
    apiClient: { getCurrentUserId: () => 'alice', getUrl: path => `http://one.test${path}` },
    JE: { pluginConfig: { CatchUpEnabled: true }, internals: {}, t: () => '', toast: (text, ms) => { toasts.push(text); lasted.push(ms); }, session: { getEpoch: () => 0, isCurrent: () => true, onUserChange() {} },
      core: { ui: { skeletonGridHtml: () => '' }, api: { plugin: async () => ({ items: [] }),
        jf: async (path, options) => { calls.push({ path, method: options?.method, timeoutMs: options?.timeoutMs });
          return path === '/Users/Me' ? { Policy: { IsAdministrator: false } } : jf ? jf(path, options) : { Items: [film('a'), film('b'), film('c')] }; } } } } });
  t.after(() => h.close());
  h.window.localStorage.setItem('je-catchup-dismissed-alice', JSON.stringify(dismissed)); h.window.localStorage.setItem('je-catchup-mode', mode);
  if (tv) h.document.documentElement.classList.add('layout-tv');
  for (const file of ['core', 'styles', 'deck', 'activity', 'page']) h.load(`enhanced/catchup/catchup-${file}.js`);
  h.JE.catchUpPage.renderPage(h.document.querySelector('main')); await settle();
  return { ...h, calls, toasts, lasted, writes: () => calls.filter(call => call.method).map(call => `${call.method} ${call.path}`),
    lists: () => calls.filter(call => call.path.includes('IncludeItemTypes')).map(call => new URLSearchParams(call.path.split('?')[1])),
    top: () => [...h.document.querySelectorAll('.je-catchup-card:not(.leaving)')].at(-1)?.item?.Id,
    empty: () => { const el = h.document.querySelector('.je-catchup-empty'); return el.style.display === 'none' ? null : el.textContent; },
    async press(key, init = {}, target = h.document.body) {
      const event = new h.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
      if (init.handled) event.preventDefault();
      target.dispatchEvent(event); await settle(); return event;
    },
    async click(name) { h.document.querySelector(`.je-catchup-buttons .${name}`).click(); await settle(); } };
}

test('Catch Up keys: a combination, a held key and a key someone else handled are not the deck\'s', async t => {
  const h = await deck(t);
  for (const init of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }, { repeat: true }]) {
    for (const key of ['ArrowLeft', 'ArrowRight', 'z']) {
      assert.equal((await h.press(key, init)).defaultPrevented, false, `${key} ${JSON.stringify(init)}`);
      assert.equal(h.top(), 'a');
    }
  }
  await h.press('ArrowRight', { handled: true });
  assert.equal(h.top(), 'a'); assert.deepEqual(h.writes(), []); assert.equal(h.S?.state.dismissed.size ?? 0, 0);
  await h.press('ArrowLeft'); assert.equal(h.top(), 'b', 'the plain key still works');
  await h.press('z', { ctrlKey: true }); assert.equal(h.top(), 'b', 'Ctrl+Z is not Rewind');
  await h.press('z'); assert.equal(h.top(), 'a');
});
test('Catch Up keys: arrows belong to a control that was reached by keyboard, and to the remote on a TV', async t => {
  const h = await deck(t), tab = h.document.querySelector('[data-mode="Series"]'), hint = () => h.document.querySelector('.je-catchup-hint').textContent;
  h.document.body.insertAdjacentHTML('beforeend', '<button id="header">Header</button>');
  for (const control of [tab, h.document.getElementById('header')]) {
    await h.press('Tab'); control.focus();
    assert.equal((await h.press('ArrowRight', {}, control)).defaultPrevented, false);
    assert.equal(h.top(), 'a');
  }
  h.document.body.dispatchEvent(new h.window.Event('pointerdown', { bubbles: true }));
  await h.press('ArrowLeft', {}, tab); assert.equal(h.top(), 'b', 'after a click on it the arrows are the deck\'s again');
  await h.press('Tab'); h.document.querySelector('.je-catchup-buttons .l').focus();
  await h.press('ArrowLeft'); assert.equal(h.top(), 'c', 'its own buttons are part of the deck');
  assert.notEqual(hint(), '');
  h.document.documentElement.classList.add('layout-tv');
  for (const key of ['ArrowLeft', 'ArrowRight', 'Backspace', 'z']) assert.equal((await h.press(key)).defaultPrevented, false);
  assert.equal(h.top(), 'c');
  h.JE.catchUpPage.renderPage(h.document.querySelector('main')); assert.equal(hint(), '', 'and nothing speaks of keys there');
});
for (const [name, init, rewinds] of [['a Russian keyboard', { key: 'я', code: 'KeyZ' }, true], ['caps lock', { key: 'Z', code: 'KeyZ' }, true], ['a German keyboard, where Y lies there', { key: 'y', code: 'KeyZ' }, false], ['its own Z', { key: 'z', code: 'KeyY' }, true]]) {
  test(`Catch Up keys: Z rewinds with ${name}: ${rewinds}`, async t => {
    const h = await deck(t); await h.press('ArrowLeft'); assert.equal(h.top(), 'b');
    await h.press(init.key, { code: init.code }); assert.equal(h.top(), rewinds ? 'a' : 'b');
  });
}
test('Catch Up is left when Jellyfin keeps its page while another one is open', async t => {
  const h = await deck(t); h.JE.catchUpPage.leave();
  await h.press('ArrowLeft'); assert.equal(h.window.localStorage.getItem('je-catchup-dismissed-alice'), '[]');
  assert.equal(h.document.querySelector('.je-catchup-card'), null);
});
test('Catch Up reads its first titles when its link is reached, and shows them in the task it opens', async t => {
  const h = await deck(t); h.JE.catchUpPage.leave(); h.window.dispatchEvent(new h.window.Event('je-hidden-content-changed'));
  h.JE.catchUpPage.prepare(); await settle(); const read = h.lists().length;
  h.JE.catchUpPage.renderPage(h.document.querySelector('main'));
  assert.equal(h.top(), 'a'); assert.equal(h.lists().length, read + 1, 'only what comes after is read');
});
for (const [name, html] of [['the Enhanced panel', '<div id="jellyfin-enhanced-panel"><button></button></div>'],
  ['a Jellyfin dialog', '<div class="dialogContainer"><div class="dialog opened"><button></button></div></div>'],
  ['an item menu', '<div class="dialogContainer"><div class="dialog actionSheet opened"><button></button></div></div>']]) {
  test(`Catch Up keys: nothing is swiped or rewound behind ${name}`, async t => {
    const h = await deck(t); await h.press('ArrowLeft'); assert.equal(h.top(), 'b');
    const over = h.document.createElement('div'); over.innerHTML = html; h.document.body.append(over);
    for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'Backspace', 'z']) await h.press(key, {}, over.querySelector('button'));
    assert.equal(h.top(), 'b'); assert.deepEqual(h.writes(), []);
    over.remove(); await h.press('Backspace'); assert.equal(h.top(), 'a');
  });
}

// Jellyfin 13 has no /Users/{id}/Items/{id}/Rating any more.
for (const [before, undo] of [[true, 'POST /UserItems/a/Rating?userId=alice&likes=true'], [false, 'POST /UserItems/a/Rating?userId=alice&likes=false'], [undefined, 'DELETE /UserItems/a/Rating?userId=alice'], [null, 'DELETE /UserItems/a/Rating?userId=alice']]) {
  test(`Catch Up rewind of a watchlist swipe puts back a rating of ${before}`, async t => {
    const liked = film('a', { UserData: { Played: false, PlayCount: 0, PlaybackPositionTicks: 0, ...(before === undefined ? {} : { Likes: before }) } });
    const h = await deck(t, { jf: async (_path, options) => options?.method ? {} : { Items: [liked, film('b')] } });
    await h.click('u'); await h.click('z');
    assert.deepEqual(h.writes(), ['POST /UserItems/a/Rating?userId=alice&likes=true', undo]);
    assert.equal(h.top(), 'a');
  });
}
test('Catch Up asks nothing at the addresses that begin with a user, which Jellyfin 13 can switch off', async t => {
  const asked = [];
  const h = await deck(t, { jf: async (path, options) => { asked.push(`${options?.method ?? 'GET'} ${path.split('?')[0]}`); return options?.method ? {} : { Items: [film('a', { UserData: { Played: false, PlayCount: 1, PlaybackPositionTicks: 5, LastPlayedDate: '2026-01-02T03:04:05Z' } }), film('b')] }; } });
  await h.press('ArrowRight'); await h.click('z');
  assert.ok(asked.includes('POST /UserPlayedItems/a') && asked.includes('POST /UserItems/a/UserData'), 'the swipe and its undo were sent');
  assert.deepEqual(asked.filter(request => / \/Users\/(?!Me$)/.test(request)), []);
});
test('Catch Up watchlist swipe is not sent when the rating before it cannot be read', async t => {
  const h = await deck(t, { jf: async path => { if (path.includes('Ids=')) throw new Error('offline'); return { Items: [film('a'), film('b')] }; } });
  await h.click('u');
  assert.deepEqual(h.writes(), []); await h.click('l'); assert.equal(h.top(), 'a', 'it is back, behind the card on top');
});

/** A library of `total` films as Jellyfin lists it: a random page, or a page of a fixed order. */
const library = (total, first = 0) => async path => {
  const query = new URLSearchParams(path.split('?')[1]), limit = Number(query.get('Limit'));
  const start = query.get('SortBy') === 'Random' ? first : Number(query.get('StartIndex') || 0);
  const Items = Array.from({ length: Math.min(limit, Math.max(0, total - start)) }, (_, i) => film(`f${start + i}`));
  // Not told to count, Jellyfin says how many it gave.
  return { TotalRecordCount: query.get('EnableTotalRecordCount') === 'false' ? Items.length : total, Items };
};
const names = (from, to) => Array.from({ length: to - from }, (_, i) => `f${from + i}`);
test('Catch Up looks further when a random page holds only dismissed titles', async t => {
  const h = await deck(t, { jf: library(700), dismissed: names(0, 650) });
  assert.equal(h.top(), 'f650'); assert.equal(h.empty(), null);
  const further = h.lists().filter(query => query.get('SortBy') !== 'Random');
  assert.ok(h.lists().every(query => query.get('EnableTotalRecordCount') === 'false'), 'nobody waits for the list to be counted');
  assert.ok(further.length > 0); assert.ok(further.every(query => query.get('Filters') === 'IsUnplayed'));
});
test('Catch Up says nothing is left only after the whole list was looked at, and then asks no more', async t => {
  const h = await deck(t, { jf: library(450), dismissed: names(0, 450) });
  assert.equal(h.top(), undefined); assert.equal(h.empty(), 'Nothing more to show here.');
  const starts = h.lists().filter(query => query.get('SortBy') !== 'Random').map(query => Number(query.get('StartIndex')));
  assert.equal(new Set(starts).size, starts.length, 'each part of the list once'); assert.ok(Math.max(...starts) < 450);
});
test('Catch Up needs one request when the random page was the whole list', async t => {
  const h = await deck(t, { jf: library(3), dismissed: names(0, 3) });
  assert.equal(h.empty(), 'Nothing more to show here.');
  assert.ok(h.lists().every(query => query.get('SortBy') === 'Random'));
});

/** Four shows with two seasons each, of which somebody has begun the first episode. `answer(method, path)` answers instead when it returns something. */
async function shows(t, answer = () => undefined, options = {}) {
  const h = await deck(t, { ...options, mode: 'Series', jf: async (path, { method } = {}) => {
    const own = await answer(method, path);
    if (own !== undefined) return own;
    if (method) return {};
    if (path.includes('/Seasons?')) return { Items: [1, 2].map(n => ({ Id: `${path.split('/')[2]}-s${n}`, Name: 'S', IndexNumber: n, ChildCount: 3, UserData: { UnplayedItemCount: 3 } })) };
    if (path.includes('ParentId=')) return { Items: ['e1', 'e2'].map((Id, i) => ({ Id, UserData: { Played: false, PlayCount: 0, PlaybackPositionTicks: i ? 0 : 5000, ...(i ? {} : { LastPlayedDate: '2026-02-03T04:05:06Z' }) } })) };
    return { Items: ['one', 'two', 'three', 'four'].map(id => film(id, { Type: 'Series' })) };
  } });
  const modal = h.document.querySelector('.je-catchup-modal'), picks = () => [...modal.querySelectorAll('.je-catchup-grid button')];
  return { ...h, modal, picks, asks: () => modal.style.display === 'flex', seasons: () => h.calls.filter(call => call.path.includes('/Seasons?')).length,
    marked: () => h.calls.filter(call => call.method === 'POST' && call.path.startsWith('/UserPlayedItems/')).map(call => call.path.split(/[/?]/)[2]),
    /** Watched, up to this season; `null` is Cancel. */
    async watched(season) { await h.click('r'); if (season === null) modal.querySelector('.ghost').click(); else { picks()[season - 1].click(); modal.querySelector('.primary').click(); } await settle(); } };
}
/** A server that can hold back, or refuse, everything a Rewind sends. */
const rewinding = () => {
  let gate = null;
  return { hold() { gate = Promise.withResolvers(); return gate; }, open() { gate?.resolve(); gate = null; },
    answer: async (method, path) => { if (method === 'DELETE' || path.includes('/UserData?')) await gate?.promise; return undefined; } };
};
test('Catch Up: a Rewind that fails while the seasons are asked for closes the question, and no other show is marked', async t => {
  const server = rewinding(), h = await shows(t, server.answer);
  await h.watched(2); assert.equal(h.top(), 'two');
  const gate = server.hold(); await h.click('z'); await h.click('r'); assert.equal(h.top(), 'one'); assert.equal(h.asks(), true);
  gate.reject(new Error('refused')); await settle();
  assert.equal(h.top(), 'two'); assert.equal(h.asks(), false);
  h.picks()[1]?.click(); h.modal.querySelector('.primary').click(); await settle();
  assert.deepEqual(h.marked(), ['one'], 'only what was asked about and answered');
});
test('Catch Up: a Rewind that failed can be repeated, also when the show was swiped again meanwhile', async t => {
  const server = rewinding(), h = await shows(t, server.answer);
  await h.watched(2);
  const gate = server.hold(); await h.click('z'); await h.click('u'); assert.equal(h.top(), 'two');
  gate.reject(new Error('refused')); await settle(); server.open();
  assert.deepEqual(h.toasts, ['Rewind did not finish for one. Press it again to go on.']); assert.equal(h.top(), 'two');
  const before = h.writes().length;
  await h.click('z'); await h.click('z'); await settle();
  assert.deepEqual(h.writes().slice(before).map(write => write.split('?')[0]).sort(), ['DELETE /UserItems/one/Rating', 'DELETE /UserPlayedItems/e2', 'POST /UserItems/e1/UserData']);
  assert.equal(h.top(), 'one');
});
test('Catch Up: the seasons of a show that is being rewound are read when that has ended', async t => {
  const server = rewinding(), h = await shows(t, server.answer);
  await h.watched(1); server.hold(); await h.click('z'); await sleep(1000);
  const read = h.seasons(); await h.click('r');
  assert.equal(h.seasons(), read, 'their counts are neither the old nor the new ones yet'); assert.equal(h.asks(), true); assert.equal(h.modal.querySelector('.primary').disabled, true);
  server.open(); await settle();
  assert.equal(h.seasons(), read + 1); assert.equal(h.picks().length, 2);
});
/** No answer to a write came, as core/api says it. */
const noAnswer = h => Object.assign(new h.window.Error('unknown'), { name: 'MutationUncertainError' });
test('Catch Up: a server that is still marking a long show is given time, and nobody is told that it was not marked', async t => {
  let h; const played = [];
  h = await shows(t, async (method, path) => {
    if (method === 'POST' && path.startsWith('/UserPlayedItems/')) { played.push('e1'); throw noAnswer(h); }
    if (method === 'DELETE' || method && path.includes('/UserData?')) played.length = 0;
    return played.length && !method && path.includes('ParentId=') ? { Items: ['e1', 'e2'].map(Id => ({ Id, UserData: { Played: played.includes(Id), PlayCount: 0, PlaybackPositionTicks: 0 } })) } : undefined;
  });
  await h.watched(2);
  assert.ok(h.calls.find(call => call.method === 'POST').timeoutMs >= 60_000);
  assert.deepEqual(h.toasts, ['Your swipe of one may not have been saved, or only in part. Rewind takes it back.']); assert.equal(h.top(), 'two');
  await h.click('z');
  await sleep(10_000);
  assert.equal(h.top(), 'one'); assert.ok(h.writes().some(write => write.startsWith('DELETE /UserPlayedItems/e2')), 'it can be taken back');
});
/** Shows of which a server has `after` played once it was told to mark them, and answers that with `refusal`. */
const half = (t, refusal, after) => {
  let sent = false, page; const state = () => ({ Items: ['e1', 'e2'].map((Id, i) => ({ Id, UserData: { Played: sent && i < after(), PlayCount: 0, PlaybackPositionTicks: 0 } })) });
  return shows(t, async (method, path) => {
    if (method === 'POST' && path.startsWith('/UserPlayedItems/')) { sent = true; throw await refusal(page); }
    return !method && path.includes('ParentId=') ? state() : undefined;
  }).then(h => page = h);
};
/** A refusal as core/api says it: an error of the page's own window, as the deck asks what kind it is. */
const status = (h, code) => Object.assign(new h.window.Error(`HTTP ${code}`), { name: 'HttpError', status: code });
for (const [what, code, played, sure] of [['a proxy that waited no longer (504)', 504, 0, false], ['a proxy that waited no longer (524)', 524, 1, false], ['a server that broke off in the middle', 500, 1, false], ['a server that refused', 403, 0, true]])
  test(`Catch Up: a show after ${what} ${sure ? 'was not marked' : 'may be marked in part, and Rewind still has it'}`, async t => {
    const h = await half(t, page => status(page, code), () => played);
    await h.watched(2); await sleep(5000);
    assert.deepEqual(h.toasts, [sure ? 'one was not marked as watched. It is back in the pile.' : 'Your swipe of one may not have been saved, or only in part. Rewind takes it back.']);
    await h.click('z'); await sleep(10_000);
    assert.equal(h.writes().filter(write => write.startsWith('DELETE ')).length, sure ? 0 : 1);
  });
test('Catch Up: Rewind takes back the show that the message speaks of, also when others were swiped since', async t => {
  const answer = Promise.withResolvers(), h = await half(t, () => answer.promise, () => 1);
  await h.watched(2); await h.click('l'); assert.equal(h.top(), 'three');
  answer.resolve(status(h, 504)); await settle();
  assert.match(h.toasts[0], /of one may not .* Rewind takes it back\.$/); assert.ok(h.lasted[0] >= 6000, 'long enough for somebody who has gone on');
  await h.click('z'); assert.equal(h.top(), 'one');
  await h.click('l'); await h.click('z'); await h.click('z'); assert.equal(h.top(), 'two', 'and then the others');
});
test('Catch Up: nobody on the other tab is told that Rewind takes a show back', async t => {
  const answer = Promise.withResolvers(), h = await half(t, () => answer.promise, () => 1);
  await h.watched(2); h.document.querySelector('[data-mode="Movie"]').click(); await settle();
  answer.resolve(status(h, 504)); await settle();
  assert.deepEqual(h.toasts, ['Your swipe of one may not have been saved, or only in part.']);
});
test('Catch Up: a Rewind waits until the server has ended with a show it was still at', async t => {
  let played = 1; const h = await half(t, page => status(page, 504), () => played), unmarked = () => h.writes().filter(write => write.startsWith('DELETE ')).length;
  await h.watched(2); await h.click('z'); assert.equal(h.top(), 'one', 'it is on screen at once'); assert.equal(unmarked(), 0);
  played = 2; await sleep(10_000); assert.equal(unmarked(), 1);
});
/** Shows whose marking the server begins and does not end until `answer` says so. */
const slow = async t => {
  const answer = Promise.withResolvers(), h = await shows(t, async (method, path) => { if (method === 'POST' && path.startsWith('/UserPlayedItems/')) await answer.promise; return undefined; });
  return { ...h, answer };
};
test('Catch Up: a long show that is taken back while it waits for its turn is never marked, and can be asked about at once', async t => {
  const h = await slow(t);
  for (let i = 0; i < 3; i++) await h.watched(2);
  await h.click('z'); assert.equal(h.top(), 'three'); await h.click('r'); assert.equal(h.picks().length, 2, 'its seasons are there');
  h.modal.querySelector('.ghost').click(); h.answer.resolve(); await settle();
  assert.deepEqual(h.marked(), ['one', 'two']); assert.deepEqual(h.writes().filter(write => write.startsWith('DELETE ')), []); assert.deepEqual(h.toasts, []);
});
test('Catch Up: of a show whose seasons are half sent, Rewind puts back those that were', async t => {
  const answer = Promise.withResolvers(), h = await shows(t, async (method, path) => {
    if (method === 'POST' && path.startsWith('/UserPlayedItems/')) await answer.promise;
    if (path.includes('/Seasons?')) return { Items: [1, 2, 3, 4].map(n => ({ Id: `s${n}`, Name: 'S', IndexNumber: n, ChildCount: 2, UserData: { UnplayedItemCount: 2 } })) };
    const season = /ParentId=(s\d)/.exec(path)?.[1];
    return season ? { Items: [1, 2].map(n => ({ Id: `${season}e${n}`, UserData: { Played: false, PlayCount: 0, PlaybackPositionTicks: 0 } })) } : undefined;
  });
  await h.watched(3); await h.click('z'); answer.resolve(); await settle();
  assert.deepEqual(h.marked(), ['s1', 's2']); assert.deepEqual(h.writes().filter(write => write.startsWith('DELETE ')).map(write => write.split('?')[0]), ['DELETE /UserPlayedItems/s1', 'DELETE /UserPlayedItems/s2']);
});
test('Catch Up: a Rewind that the server overtook all the same is not said to be done', async t => {
  let played = 1; const h = await half(t, page => status(page, 504), () => played);
  await h.watched(2); await h.click('z'); await sleep(20_000);
  assert.match(h.toasts.at(-1), /Rewind did not finish for one/); assert.equal(h.top(), 'two');
  played = 0; await h.click('z'); await sleep(20_000); assert.equal(h.toasts.length, 2); assert.equal(h.top(), 'one');
});
test('Catch Up: a film that the server saves a moment too late is not said to be unmarked', async t => {
  let h, sent = false, played = false;
  h = await deck(t, { jf: async (path, options) => {
    if (options?.method) { sent = true; setTimeout(() => { played = true; }, 1500); throw noAnswer(h); }
    return path.includes('IncludeItemTypes') ? { Items: [film('a'), film('b'), film('c')] } : { Items: [film('a', { UserData: { Played: played, PlayCount: 0, PlaybackPositionTicks: 0 } })] };
  } });
  await h.click('r'); await sleep(10_000); assert.equal(sent, true); assert.deepEqual(h.toasts, []); assert.equal(h.top(), 'b');
});
test('Catch Up: long shows leave two of the four places to everything else', async t => {
  const answer = Promise.withResolvers(); let open = 0, most = 0;
  const h = await shows(t, async (method, path) => {
    if (method !== 'POST' || !path.startsWith('/UserPlayedItems/')) return undefined;
    most = Math.max(most, ++open); await answer.promise; open--; return {};
  });
  for (let i = 0; i < 4; i++) await h.watched(2);
  assert.equal(most, 2);
  answer.resolve(); await settle(); assert.deepEqual(h.marked(), ['one', 'two', 'three', 'four']); assert.equal(most, 2);
});
for (const [what, after, toast] of [['is there', true, undefined], ['is not there', false, 'a was not marked as watched. It is back in the pile.'], ['cannot be asked for', null, 'Your swipe of a may not have been saved, or only in part. Rewind takes it back.']])
  test(`Catch Up: after a write without an answer the server is asked, and the film ${what}`, async t => {
    let h, sent = false;
    h = await deck(t, { jf: async (path, options) => {
      if (options?.method) { sent = true; throw noAnswer(h); }
      if (path.includes('IncludeItemTypes')) return { Items: [film('a'), film('b'), film('c')] };
      if (sent && after === null) throw new Error('offline');
      return { Items: [film('a', { UserData: { Played: sent && after, PlayCount: 0, PlaybackPositionTicks: 0 } })] };
    } });
    await h.click('r'); await sleep(10_000); assert.deepEqual(h.toasts, toast ? [toast] : []);
  });
test('Catch Up: whoever comes back from a long film finds the same pile, without what was watched', async t => {
  let away = false;
  const h = await deck(t, { jf: async path => /&Ids=[^&]*,/.test(path) ? { Items: [film('b'), film('c')] } : { Items: away ? [film('x')] : [film('a'), film('b'), film('c')] } });
  h.JE.catchUpPage.leave(); away = true; await sleep(3 * 3600_000);
  h.JE.catchUpPage.renderPage(h.document.querySelector('main')); assert.equal(h.top(), 'a');
  await settle(); assert.equal(h.top(), 'b', 'the one that was watched meanwhile has gone');
});
test('Catch Up: a pile of some time ago that the server cannot be asked about gives way to a new one', async t => {
  let away = false;
  const h = await deck(t, { jf: async path => { if (/&Ids=[^&]*,/.test(path)) throw new Error('offline'); return { Items: away ? [film('x')] : [film('a'), film('b'), film('c')] }; } });
  h.JE.catchUpPage.leave(); away = true; await sleep(3 * 3600_000);
  h.JE.catchUpPage.renderPage(h.document.querySelector('main')); await settle();
  assert.equal(h.top(), 'x', 'some of it may be out of bounds by now');
});
test('Catch Up: a new pile does not come under the question somebody is answering', async t => {
  const gate = Promise.withResolvers(); let away = false;
  const h = await shows(t, async (method, path) => { if (/&Ids=[^&]*,/.test(path)) await gate.promise; return away && path.includes('IncludeItemTypes') ? { Items: [film('x', { Type: 'Series' })] } : undefined; });
  h.JE.catchUpPage.leave(); away = true; await sleep(3 * 3600_000);
  h.JE.catchUpPage.renderPage(h.document.querySelector('main')); await settle();
  const modal = h.document.querySelector('.je-catchup-modal'); await h.click('r'); assert.equal(modal.style.display, 'flex');
  gate.reject(new Error('offline')); await settle();
  assert.equal(modal.style.display, 'flex'); assert.equal(h.top(), 'one');
  modal.querySelectorAll('.je-catchup-grid button')[1].click(); modal.querySelector('.primary').click(); await settle();
  assert.deepEqual(h.marked(), ['one'], 'what was asked is what is marked'); assert.equal(h.top(), 'x', 'and then the new pile');
});
test('Catch Up: a pile read ahead some time ago is compared with the server, one read just now is not', async t => {
  const h = await deck(t), compared = () => h.calls.filter(call => /&Ids=[^&]*,/.test(call.path)).length;
  const again = async wait => {
    h.JE.catchUpPage.leave(); h.window.dispatchEvent(new h.window.Event('je-hidden-content-changed'));
    h.JE.catchUpPage.prepare(); await sleep(wait);
    h.JE.catchUpPage.renderPage(h.document.querySelector('main')); assert.equal(h.top(), 'a'); await settle();
  };
  await again(100); assert.equal(compared(), 0);
  await again(60_000); assert.equal(compared(), 1);
});
test('Catch Up on a TV: the remote is in the question while it is open and on the same button after it, and no button names a key', async t => {
  const h = await shows(t, undefined, { tv: true }), button = h.document.querySelector('.je-catchup-buttons .r');
  button.focus(); await h.click('r');
  assert.ok(h.modal.classList.contains('focuscontainer')); assert.equal(h.document.activeElement, h.picks()[0]);
  h.modal.querySelector('.ghost').focus(); h.modal.querySelector('.ghost').click(); assert.equal(h.document.activeElement, button);
  await sleep(1000); await h.click('r'); h.picks()[1].click(); h.modal.querySelector('.primary').focus(); h.modal.querySelector('.primary').click();
  assert.equal(h.document.activeElement, button); assert.equal(h.top(), 'two');
  for (const one of h.document.querySelectorAll('.je-catchup-buttons button')) assert.doesNotMatch(`${one.title}${one.getAttribute('aria-label')}`, /[()]/);
});
test('Catch Up: a double click on a button swipes one title', async t => {
  const h = await deck(t), press = detail => h.document.querySelector('.je-catchup-buttons .l').dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, detail }));
  press(1); press(2); assert.equal(h.top(), 'b');
  await sleep(400); press(1); assert.equal(h.top(), 'c');
});
test('Catch Up: a held OK or Enter swipes one title, and answers nothing in the question it opened', async t => {
  /** A button as a browser has it: Enter clicks it, and each repeat does again. */
  const enter = async (h, el, repeat) => { if (!(await h.press('Enter', { repeat }, el)).defaultPrevented) el.click(); await settle(); };
  const h = await deck(t), dismiss = h.document.querySelector('.je-catchup-buttons .l');
  await enter(h, dismiss, false); for (let i = 0; i < 5; i++) await enter(h, dismiss, true);
  assert.equal(h.top(), 'b'); await enter(h, dismiss, false); assert.equal(h.top(), 'c');
  const bare = await deck(t, { tv: true }), ok = bare.document.querySelector('.je-catchup-buttons .l');
  for (let i = 0; i < 10; i++) { await enter(bare, ok, false); await sleep(100); }
  assert.equal(bare.top(), 'b', 'also from a remote that does not say that it is held');
  const tv = await shows(t, undefined, { tv: true }), check = tv.document.querySelector('.je-catchup-buttons .r');
  check.focus(); await enter(tv, check, false); assert.equal(tv.asks(), true);
  for (let i = 0; i < 5; i++) await enter(tv, tv.document.activeElement, true);
  assert.equal(tv.asks(), true); assert.equal(tv.modal.querySelector('.primary').disabled, true, 'nothing is chosen');
});
test('Catch Up: Back closes the question about the seasons, and goes no further', async t => {
  const h = await shows(t, undefined, { tv: true }), button = h.document.querySelector('.je-catchup-buttons .r'), after = [];
  h.document.addEventListener('keydown', event => after.push(event.defaultPrevented));
  button.focus(); await h.click('r'); assert.equal(h.asks(), true);
  assert.equal((await h.press('Escape', {}, h.document.activeElement)).defaultPrevented, true);
  assert.equal(h.asks(), false); assert.equal(h.document.activeElement, button); assert.deepEqual(after, [true]);
  for (const init of [{ key: 'GamepadB', keyCode: 27 }, { key: 'XF86Back', keyCode: 10009 }]) {
    await sleep(1000); await h.click('r'); assert.equal(h.asks(), true);
    assert.equal((await h.press(init.key, init, h.document.activeElement)).defaultPrevented, true); assert.equal(h.asks(), false, `${init.key} too`);
  }
  assert.equal((await h.press('Escape', {}, button)).defaultPrevented, false, 'without a question it is not the deck\'s'); assert.deepEqual(h.marked(), []);
});
