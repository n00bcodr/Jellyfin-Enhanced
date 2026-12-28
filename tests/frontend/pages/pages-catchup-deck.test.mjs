// Catch Up deck: which keys it takes, what Rewind puts back on the watchlist, and when it says nothing is left.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';
import { settle } from '../helpers/runtime/clock.mjs';
import { checkPhoneBack } from '../helpers/window-keys.mjs';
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
// Jellyfin gives a film whose file was replaced (Radarr found a better one, a folder was renamed) a new id.
const numbered = (id, tmdb, extra = {}) => film(id, { ...(tmdb && { ProviderIds: { Tmdb: tmdb } }), ...extra });
/** Answers from what is in the library now: a list of one kind, or the titles that are named. */
const holding = titles => async path => {
  const query = new URLSearchParams(path.split('?')[1]), ids = query.get('Ids')?.split(','), kind = query.get('IncludeItemTypes');
  return { Items: titles.filter(title => ids ? ids.includes(title.Id) : title.Type === kind).map(({ ProviderIds, ...title }) => query.get('Fields')?.includes('ProviderIds') ? { ...title, ProviderIds } : title) };
};
const DISMISSED = 'je-catchup-dismissed-alice:http%3A%2F%2Fone.test%2F';
/** Another visit to the page: the piles that were read before are gone, what the browser has stored is not. */
async function openAgain(h, mode) {
  h.JE.catchUpPage.leave(); h.window.dispatchEvent(new h.window.Event('je-hidden-content-changed'));
  if (mode) h.window.localStorage.setItem('je-catchup-mode', mode);
  h.JE.catchUpPage.renderPage(h.document.querySelector('main')); await settle();
}
test('Catch Up: a film that was dismissed stays away when its file is replaced', async t => {
  const titles = [numbered('a', '603'), numbered('b', '604'), numbered('c')], h = await deck(t, { jf: path => holding(titles)(path) });
  await h.press('ArrowLeft'); assert.equal(h.top(), 'b');
  titles[0] = numbered('better', '603');
  await openAgain(h);
  assert.equal(h.top(), 'b');
  assert.deepEqual(JSON.parse(h.window.localStorage.getItem(DISMISSED)), ['a'], 'what the version before reads is as it was');
});
test('Catch Up: what an earlier version dismissed stays away too when its file is replaced later, and no show with the same number does', async t => {
  const titles = [numbered('a', '603'), numbered('b', '604'), numbered('show', '603', { Type: 'Series' })], h = await deck(t, { jf: path => holding(titles)(path), dismissed: ['gone', 'a'] });
  assert.equal(h.top(), 'b');
  titles[0] = numbered('better', '603');
  await openAgain(h);
  assert.equal(h.top(), 'b');
  await openAgain(h, 'Series');
  assert.equal(h.top(), 'show');
});
test('Catch Up: 0 and words are no TMDB numbers, so one dismissed film with them takes no other away', async t => {
  const titles = [numbered('a', '0'), numbered('b', '0'), numbered('c', 'tt603'), numbered('d', 'tt603')], h = await deck(t, { jf: path => holding(titles)(path) });
  await h.press('ArrowLeft'); assert.equal(h.top(), 'b');
  await h.press('ArrowRight'); await h.press('ArrowLeft'); assert.equal(h.top(), 'd');
  await openAgain(h); assert.deepEqual(JSON.parse(h.window.localStorage.getItem(DISMISSED)), ['a', 'c']); assert.equal(h.top(), 'b');
});
test('Catch Up: a dismissed film is offered again after Rewind, also when the version before took it back', async t => {
  const titles = [numbered('a', '603'), numbered('b', '604')], h = await deck(t, { jf: path => holding(titles)(path) });
  await h.press('ArrowLeft'); await h.press('Backspace'); assert.equal(h.top(), 'a');
  titles[0] = numbered('better', '603');
  await openAgain(h); assert.equal(h.top(), 'better');
  await h.press('ArrowLeft'); assert.equal(h.top(), 'b');
  // The version before knows the list of ids and nothing else.
  h.window.localStorage.setItem(DISMISSED, '[]');
  await openAgain(h); assert.equal(h.top(), 'better');
});
test('Catch Up: old entries are looked up a hundred at a time and once, and what another tab dismissed meanwhile stays', async t => {
  const titles = Array.from({ length: 250 }, (_, i) => numbered(`old${i}`, String(1000 + i))), asked = [];
  let answer; const waits = new Promise(resolve => { answer = resolve; });
  const h = await deck(t, { dismissed: titles.map(title => title.Id), jf: async path => {
    const ids = new URLSearchParams(path.split('?')[1]).get('Ids');
    if (ids) { asked.push(ids.split(',').length); await waits; }
    return holding([...titles, numbered('b', '604')])(path);
  } });
  assert.equal(h.top(), 'b', 'no card waits for it');
  h.window.localStorage.setItem(DISMISSED, '["other"]');
  answer(); await settle();
  assert.deepEqual(asked, [100, 100, 50]);
  assert.equal(h.window.localStorage.getItem(DISMISSED), '["other"]');
  h.document.querySelector('[data-mode="Series"]').click(); await settle();
  assert.equal(asked.filter(count => count === 100).length, 2);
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
test('Catch Up: on a phone Back closes the question for the seasons, and the page stays', async t => {
  const h = await shows(t);
  const open = async () => { if (!h.top()) { h.JE.catchUpPage.renderPage(h.document.querySelector('main')); await settle(); } await h.click('r'); };
  await checkPhoneBack(h, { open, find: () => h.document.querySelector('.je-catchup-modal'), opens: () => h.JE.catchUpPage.leave() });
  assert.deepEqual(h.marked(), []);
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
/**
 * A server that keeps play states as Jellyfin 12.4 does. Marking makes the count at least one, keeps a date that is there, else writes
 * its own, and takes the resume point away; of a show it answers with none of the episodes. Its clock is not the browser's.
 */
const keeps = (states, { show = false, inside = () => Object.keys(states), item = () => ({}) } = {}) => {
  const blank = { Played: false, PlayCount: 0, PlaybackPositionTicks: 0 }; let ahead = 7 * 3600_000;
  for (const id of Object.keys(states)) states[id] = { ...blank, ...states[id] };
  const server = { states, now: (later = 0) => new Date(Date.now() + (ahead += later)).toISOString(), read: () => inside().map(Id => ({ Id, ...item(Id), UserData: states[Id] })), fail: () => {},
    jf: async (path, options) => {
      await server.fail(path, options);
      if (path === '/GetUtcTime') return { RequestReceptionTime: server.now(), ResponseTransmissionTime: server.now() };
      const [, id, last] = /\/User(?:Played)?Items\/([^/?]+)(?:\/(\w+))?/.exec(path) ?? [], season = Object.keys(states).filter(one => item(one).SeasonId === id), within = id in states ? [id] : season.length ? season : Object.keys(states);
      if (options?.method === 'DELETE') { for (const one of within) states[one] = blank; return blank; }
      if (last === 'UserData') return states[id] = { ...states[id], ...JSON.parse(JSON.stringify(options.body)) };
      if (options?.method) { for (const one of within) states[one] = { Played: true, PlayCount: Math.max(states[one].PlayCount, 1), PlaybackPositionTicks: 0, LastPlayedDate: states[one].LastPlayedDate ?? server.now() }; return within.length > 1 ? { Played: true, PlayCount: 0, PlaybackPositionTicks: 0 } : states[id]; }
      if (path.includes('IncludeItemTypes')) return { Items: (show ? ['show', 'other'] : [...Object.keys(states), 'other']).map(id => film(id, show ? { Type: 'Series', ChildCount: 1 } : {})) };
      const parent = /ParentId=([^&]+)/.exec(path)?.[1], all = server.read(); return { Items: all.some(one => one.SeasonId === parent) ? all.filter(one => one.SeasonId === parent) : all };
    } };
  return server;
};
const HALF_HOUR = 18_000_000_000, LONG_AGO = '2026-02-03T04:05:06.1234567Z', NOT_DONE = title => `Rewind did not finish for ${title}. Press it again to go on.`, STAYS = title => `${title}: what may have been watched since the swipe stays marked as watched.`;
const HOUR = 3600_000, played = (server, more, later = HOUR) => ({ Played: true, PlayCount: 2, PlaybackPositionTicks: 0, LastPlayedDate: server.now(later), ...more });
// What a title is after the swipe and a playback, and what of that Rewind takes back. (Jellyfin 12.4 leaves a marked title marked when it is played, and does
// not always count a playback that comes after a mark, so that the date can be all that differs.)
const since = { 'stopped in the middle': [server => played(server, { PlaybackPositionTicks: HALF_HOUR }), () => ({ Played: false })], 'watched to its end': [server => played(server)],
  'watched to its end, and not counted': [server => played(server, { PlayCount: 1 })], 'taken to its end within seconds': [server => played(server, { PlayCount: 1 }, 3000)], 'left after a moment, which only counts': [server => ({ ...server.states.a, PlayCount: 2 }), before => ({ Played: false, PlaybackPositionTicks: before.PlaybackPositionTicks ?? 0 })] };
for (const [what, [play, back]] of Object.entries(since)) for (const [begun, before] of [['untouched', {}], ['begun', { PlayCount: 1, PlaybackPositionTicks: 5000, LastPlayedDate: LONG_AGO }]])
  test(`Catch Up: Rewind of a film that was ${what} on another device since the swipe, ${begun} before it, ${back ? 'takes back the mark and nothing else' : 'leaves it alone and says so'}`, async t => {
    const server = keeps({ a: before }), h = await deck(t, { jf: server.jf });
    await h.click('r'); assert.equal(server.states.a.Played, true);
    const there = server.states.a = play(server), sent = h.writes().length;
    await h.click('z');
    assert.deepEqual(server.states.a, { ...there, ...back?.(before) }); assert.deepEqual(h.writes().slice(sent), back ? ['POST /UserItems/a/UserData?userId=alice'] : []); assert.equal(h.top(), 'a'); assert.deepEqual(h.toasts, back ? [] : [STAYS('a')]);
  });
// Taking the mark away, on a TV for instance, clears the count and the date as well; the swipe had cleared the place before that.
const UNSEEN = { Played: false, PlayCount: 0, PlaybackPositionTicks: 0 }, byHand = {
  'only that': [() => UNSEEN, before => ({ ...before, Played: false })],
  'and opened it for a moment': [server => ({ ...UNSEEN, PlayCount: 1, LastPlayedDate: server.now(HOUR) }), (before, there) => ({ ...there, PlaybackPositionTicks: before.PlaybackPositionTicks })],
  'and began it anew': [server => played(server, { Played: false, PlayCount: 1, PlaybackPositionTicks: HALF_HOUR }), (_before, there) => there] };
for (const [what, [change, back]] of Object.entries(byHand)) for (const [begun, before] of [['begun', { PlayCount: 1, PlaybackPositionTicks: 5000, LastPlayedDate: LONG_AGO }], ['watched, and begun again,', { Played: true, PlayCount: 3, PlaybackPositionTicks: 5000, LastPlayedDate: LONG_AGO }]])
  test(`Catch Up: somebody took the mark away by hand since the swipe, ${what}: Rewind of a film ${begun} before it loses no place`, async t => {
    const server = keeps({ a: before }), h = await deck(t, { jf: server.jf });
    await h.click('r'); const there = server.states.a = change(server);
    await h.click('z'); assert.deepEqual(server.states.a, back({ ...UNSEEN, ...before }, there)); assert.equal(h.top(), 'a'); assert.deepEqual(h.toasts, []);
  });
test('Catch Up: the marks of a show, or of a film with two versions, were taken away by hand since the swipe: Rewind puts back the places', async t => {
  const half = { PlayCount: 1, PlaybackPositionTicks: 5000, LastPlayedDate: LONG_AGO }, show = keeps({ e1: half, e2: {}, e3: {} }, { show: true }), was = { ...show.states }, s = await deck(t, { mode: 'Series', jf: show.jf });
  await s.click('r'); for (const id of ['e1', 'e2']) show.states[id] = UNSEEN;
  await s.click('z'); assert.deepEqual(show.states, was); assert.deepEqual(s.toasts, []);
  const two = twoVersions({ a: {}, a4k: half }), before = { ...two.states }, h = await deck(t, { jf: two.jf });
  await h.click('r'); two.states.a = two.states.a4k = UNSEEN;
  await h.click('z'); assert.deepEqual(two.states, before); assert.deepEqual(h.toasts, []);
});
test('Catch Up: a film that was watched before the swipe and begun again both before and since keeps its new place, of which there is nothing to say', async t => {
  const server = keeps({ a: { Played: true, PlayCount: 3, PlaybackPositionTicks: 5000, LastPlayedDate: LONG_AGO } }), h = await deck(t, { jf: server.jf });
  await h.click('r'); const there = server.states.a = played(server, { PlayCount: 4, PlaybackPositionTicks: HALF_HOUR });
  await h.click('z'); assert.deepEqual(server.states.a, there); assert.deepEqual(h.toasts, []); assert.equal(h.top(), 'a');
});
test('Catch Up: a film that was played more than once since the swipe can have been watched to its end: it stays as it is, and the person is told', async t => {
  const server = keeps({ a: {} }), h = await deck(t, { jf: server.jf });
  await h.click('r'); const there = server.states.a = played(server, { PlayCount: 3, PlaybackPositionTicks: HALF_HOUR });
  await h.click('z'); assert.deepEqual(server.states.a, there); assert.deepEqual(h.toasts, [STAYS('a')]); assert.equal(h.top(), 'a', 'and no second press is asked for');
});
test('Catch Up: Rewind of a show judges each episode by itself', async t => {
  const half = { PlayCount: 1, PlaybackPositionTicks: 5000, LastPlayedDate: LONG_AGO }, seen = { Played: true, PlayCount: 3, LastPlayedDate: LONG_AGO };
  const server = keeps({ e1: {}, e2: {}, e3: half, e4: half, e5: seen, e6: {}, e7: {} }, { show: true }), before = { ...server.states }, h = await deck(t, { mode: 'Series', jf: server.jf });
  await h.click('r');
  const there = { e2: played(server, { PlayCount: 1 }), e4: played(server, { PlaybackPositionTicks: HALF_HOUR }), e7: played(server, { PlaybackPositionTicks: HALF_HOUR }) }; Object.assign(server.states, there);
  await h.click('z');
  assert.deepEqual(server.states, { ...before, ...there, e4: { ...there.e4, Played: false }, e7: { ...there.e7, Played: false } }); assert.deepEqual(h.toasts, [STAYS('show')]);
});
// The phone is locked right after the swipe, or the network goes: no later look tells which dates the swipe gave. 
const asleep = { 'comes late': gate => gate.promise, 'fails': () => { throw new Error('offline'); } };
for (const [what, wait] of Object.entries(asleep)) for (const [which, states] of [['of three untouched ones', { e1: {}, e2: {}, e3: {} }], ['that was the last one left', { e1: {}, e2: { Played: true, PlayCount: 3, LastPlayedDate: LONG_AGO } }]])
  test(`Catch Up: an episode ${which}, watched to its end since the swipe, is kept when every read after the swipe ${what}`, async t => {
    const server = keeps(states, { show: true }), gate = Promise.withResolvers(), before = { ...server.states }, h = await deck(t, { mode: 'Series', jf: server.jf });
    let marked = false; server.fail = (path, options) => { if (options?.method) marked = true; else if (marked && path.includes('ParentId=')) return wait(gate); };
    await h.click('r'); const there = server.states.e1 = played(server, { PlayCount: 1 });
    gate.resolve(); await settle(); server.fail = () => {};
    await h.click('z');
    assert.deepEqual(server.states, { ...before, e1: there }); assert.deepEqual(h.toasts, [STAYS('show')]); assert.equal(h.top(), 'show');
  });
test('Catch Up: an episode watched to its end is kept when a Rewind before that could not read', async t => {
  const server = keeps({ e1: {}, e2: {} }, { show: true }), h = await deck(t, { mode: 'Series', jf: server.jf });
  let marked = false; server.fail = (path, options) => { if (options?.method) marked = true; else if (marked) throw new Error('offline'); };
  await h.click('r'); await h.click('z'); assert.deepEqual(h.toasts, [NOT_DONE('show')]);
  const there = server.states.e1 = played(server, { PlayCount: 1 }); server.fail = () => {};
  await h.click('z'); assert.deepEqual(server.states.e1, there); assert.equal(server.states.e2.Played, false); assert.equal(h.top(), 'show');
});
test('Catch Up: an episode taken to its end within seconds of the swipe is kept', async t => {
  const server = keeps({ e1: {}, e2: {}, e3: {} }, { show: true }), h = await deck(t, { mode: 'Series', jf: server.jf });
  await h.click('r'); const there = server.states.e2 = played(server, { PlayCount: 1 }, 3000);
  await h.click('z'); assert.deepEqual(server.states.e2, there); assert.deepEqual([server.states.e1.Played, server.states.e3.Played], [false, false]); assert.deepEqual(h.toasts, [STAYS('show')]);
});
/** The answer to the swipe of a show comes when `gate` opens: the phone slept meanwhile, and says so by the time that has passed. */
const slept = (server, gate) => async (path, options) => { const answer = await server.jf(path, options); if (options?.method === 'POST' && path.startsWith('/UserPlayedItems/')) { await gate.promise; await sleep(2 * HOUR); } return answer; };
for (const [what, later] of [['an hour', HOUR], ['a minute', 60_000]])
  test(`Catch Up: an episode watched to its end ${what} after the swipe is kept when the phone slept until after that`, async t => {
    const server = keeps({ e1: {}, e2: {}, e3: {} }, { show: true }), gate = Promise.withResolvers(), h = await deck(t, { mode: 'Series', jf: slept(server, gate) });
    await h.click('r'); const there = server.states.e2 = played(server, { PlayCount: 1 }, later); gate.resolve(); await sleep(3 * HOUR);
    await h.click('z'); assert.deepEqual(server.states.e2, there); assert.deepEqual([server.states.e1.Played, server.states.e3.Played], [false, false]); assert.deepEqual(h.toasts, [STAYS('show')]); assert.equal(h.top(), 'show');
  });
test('Catch Up: an episode that may have been watched since the swipe, as neither the server\'s time nor another mark is known, stays as it is, and the person is told', async t => {
  const server = keeps({ e1: {}, e2: { Played: true, PlayCount: 3, LastPlayedDate: LONG_AGO } }, { show: true }), h = await deck(t, { mode: 'Series', jf: server.jf }); server.fail = path => { if (path === '/GetUtcTime') throw new Error('refused'); };
  await h.click('r'); const there = server.states.e1 = played(server, { PlayCount: 1 });
  await h.click('z'); assert.deepEqual(server.states.e1, there); assert.deepEqual(h.toasts, [STAYS('show')]); assert.equal(h.top(), 'show');
});
test('Catch Up: without the time of the server the marks of a show tell each other by', async t => {
  const server = keeps({ e1: {}, e2: {}, e3: {} }, { show: true }), h = await deck(t, { mode: 'Series', jf: server.jf }); server.fail = path => { if (path === '/GetUtcTime') throw new Error('refused'); };
  await h.click('r'); const there = server.states.e2 = played(server, { PlayCount: 1 });
  await h.click('z'); assert.deepEqual(server.states.e2, there); assert.deepEqual([server.states.e1.Played, server.states.e3.Played], [false, false]); assert.deepEqual(h.toasts, [STAYS('show')]);
});
for (const [what, before, first] of [['after a long wait for its turn', 100_000, 5000], ['by a request that was long on its way', 0, 600_000]])
  test(`Catch Up: a show that is marked slowly, ${what}, is rewound whole`, async t => {
    const states = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`e${i}`, {}])), server = keeps(states, { show: true }), h = await deck(t, { mode: 'Series', jf: async (path, options) => {
      if (path.includes('ParentId=') && !states.e0.Played) await sleep(before);
      if (options?.method !== 'POST' || path.includes('/UserData?')) return server.jf(path, options);
      await sleep(first); for (const id of Object.keys(states)) { states[id] = { Played: true, PlayCount: 1, PlaybackPositionTicks: 0, LastPlayedDate: server.now() }; await sleep(5000); } return {};
    } });
    await h.click('r'); await sleep(before + first + 110_000); assert.ok(Object.values(states).every(state => state.Played));
    await h.click('z'); assert.ok(Object.values(states).every(state => !state.Played)); assert.deepEqual(h.toasts, []);
  });
test('Catch Up: Rewind of an untouched show leaves an episode alone that came, and was begun, since the swipe', async t => {
  const server = keeps({ e1: {}, e2: {} }, { show: true }), h = await deck(t, { mode: 'Series', jf: server.jf });
  await h.click('r'); const there = server.states.e3 = played(server, { PlaybackPositionTicks: HALF_HOUR });
  await h.click('z');
  assert.deepEqual(server.states.e3, there); assert.deepEqual([server.states.e1.Played, server.states.e2.Played], [false, false]);
});
/**
 * A film in two versions, as Jellyfin 12.4 keeps them: each has its own state, and only the first is in a list, where it is watched when either is and has the
 * later date of the two. Marking gives the other neither a count nor a date; taking the mark away clears both, whichever is asked for.
 */
const twoVersions = states => {
  const server = keeps(states), own = server.jf, later = (x, y) => [x, y].filter(Boolean).sort().at(-1);
  server.jf = async (path, options) => {
    const { a, a4k } = states, date = a4k.Played || a4k.PlaybackPositionTicks ? later(a.LastPlayedDate, a4k.LastPlayedDate) : a.LastPlayedDate, list = () => ({ ...a, Played: a.Played || a4k.Played, ...(date ? { LastPlayedDate: date } : {}) });
    if (options?.method && path.startsWith('/UserPlayedItems/')) {
      await server.fail(path, options); const film = path.startsWith('/UserPlayedItems/a?') ? 'a' : 'a4k', other = film === 'a' ? 'a4k' : 'a';
      if (options.method === 'DELETE') { states.a = states.a4k = { Played: false, PlayCount: 0, PlaybackPositionTicks: 0 }; return states.a; }
      states[film] = { Played: true, PlayCount: Math.max(states[film].PlayCount, 1), PlaybackPositionTicks: 0, LastPlayedDate: states[film].LastPlayedDate ?? server.now() }; states[other] = { ...states[other], Played: true, PlaybackPositionTicks: 0 }; return states[film];
    }
    if (!options?.method && path.includes('/UserData?')) { await server.fail(path, options); return path.startsWith('/UserItems/a4k/') ? { ItemId: 'a4k', ...a4k } : { ItemId: 'a', ...list() }; }
    if (path.includes('IncludeItemTypes')) return { Items: [film('a'), film('other')] };
    if (!options?.method && path.startsWith('/Items?')) { await server.fail(path, options); const fields = /Fields=([^&]*)/.exec(path)?.[1] ?? ''; return { Items: [{ Id: 'a', ...(fields.includes('MediaSourceCount') ? { MediaSourceCount: 2 } : {}), ...(/MediaSources\b/.test(fields) ? { MediaSources: [{ Id: 'a4k' }, { Id: 'a' }] } : {}), UserData: list() }] }; }
    return own(path, options);
  };
  return server;
};
const begunAt = { PlayCount: 1, PlaybackPositionTicks: 5000, LastPlayedDate: LONG_AGO };
for (const [where, before] of [['in neither', { a: {}, a4k: {} }], ['in the first', { a: begunAt, a4k: {} }], ['in the other', { a: {}, a4k: begunAt }], ['in both', { a: { ...begunAt, LastPlayedDate: '2026-01-02T03:04:05Z' }, a4k: begunAt }]])
  test(`Catch Up: a film with two versions, begun ${where}, is as before after Rewind`, async t => {
    const server = twoVersions(before), h = await deck(t, { jf: server.jf }), was = { ...server.states }, seen = state => ({ ...state, LastPlayedDate: undefined });
    await h.click('r'); assert.deepEqual([server.states.a.Played, server.states.a4k.Played], [true, true]);
    await h.click('z'); assert.deepEqual(h.toasts, []); assert.equal(h.top(), 'a');
    assert.deepEqual(server.states.a4k, was.a4k); assert.deepEqual(seen(server.states.a), seen(was.a), 'its own date is not to be had when that of the other is later');
    if (where !== 'in both') assert.deepEqual(server.states.a, was.a);
  });
test('Catch Up: a Rewind of a film with two versions that broke off after its first step puts back the other version the next time', async t => {
  const server = twoVersions({ a: {}, a4k: begunAt }), h = await deck(t, { jf: server.jf }), was = { ...server.states };
  await h.click('r'); server.fail = (path, options) => { if (options?.method && path.includes('/UserData?')) throw new Error('offline'); };
  await h.click('z'); assert.equal(server.states.a4k.PlaybackPositionTicks, 0); assert.deepEqual(h.toasts, [NOT_DONE('a')]);
  server.fail = () => {}; await h.click('z'); assert.deepEqual(server.states, was); assert.equal(h.toasts.length, 1);
});
for (const [what, before] of [['a film with two versions', { a: {}, a4k: begunAt }], ['a film with two versions, begun in both', { a: { ...begunAt, LastPlayedDate: LONG_AGO }, a4k: { ...begunAt, PlaybackPositionTicks: 7000 } }]])
  test(`Catch Up: a Rewind of ${what} that broke off after its first step has not finished either when the next one cannot read`, async t => {
    const server = twoVersions(before), h = await deck(t, { jf: server.jf }), was = { ...server.states }, places = () => Object.values(server.states).map(state => state.PlaybackPositionTicks);
    await h.click('r'); server.fail = (path, options) => { if (options?.method && path.includes('/UserData?')) throw new Error('offline'); };
    await h.click('z'); assert.deepEqual(h.toasts, [NOT_DONE('a')]);
    let reads = 0; server.fail = path => { if (path.startsWith('/Items?') && !reads++) throw new Error('too late'); };
    await h.click('z'); assert.deepEqual(h.toasts, [NOT_DONE('a'), NOT_DONE('a')]); assert.equal(h.top(), 'other');
    server.fail = () => {}; await h.click('z'); assert.deepEqual(places(), Object.values(was).map(state => state.PlaybackPositionTicks)); assert.equal(h.top(), 'a'); assert.equal(h.toasts.length, 2);
  });
test('Catch Up: of a film with two versions, one of them begun since the swipe, Rewind takes back the mark of both and keeps that place', async t => {
  const server = twoVersions({ a: {}, a4k: begunAt }), h = await deck(t, { jf: server.jf });
  await h.click('r'); const there = server.states.a4k = played(server, { PlaybackPositionTicks: HALF_HOUR });
  await h.click('z'); assert.deepEqual(server.states.a4k, { ...there, Played: false }); assert.equal(server.states.a.Played, false); assert.deepEqual(h.toasts, []);
});
for (const id of ['a', 'a4k']) test(`Catch Up: a film with two versions stays watched when one of them (${id}) was watched to its end since the swipe`, async t => {
  const server = twoVersions({ a: {}, a4k: begunAt }), h = await deck(t, { jf: server.jf });
  await h.click('r'); server.states[id] = played(server); const there = { ...server.states }, sent = h.writes().length;
  await h.click('z'); assert.deepEqual(server.states, there); assert.deepEqual(h.writes().slice(sent), []); assert.deepEqual(h.toasts, [STAYS('a')]);
});
// Jellyfin says the date of the version that was played last for the first one too, whose own is not to be had then.
const EARLIER = '2026-01-02T03:04:05Z', begunIn = { 'the first': { a: begunAt, a4k: {} }, 'both, the first one last': { a: begunAt, a4k: { ...begunAt, LastPlayedDate: EARLIER } }, 'both, the other one last': { a: { ...begunAt, LastPlayedDate: EARLIER }, a4k: begunAt } };
for (const [where, before] of Object.entries(begunIn)) test(`Catch Up: of a film with two versions, begun in ${where}, and begun in the other since the swipe, the first gets its place back`, async t => {
  const server = twoVersions({ ...before }), h = await deck(t, { jf: server.jf }), was = { ...server.states };
  await h.click('r'); const there = server.states.a4k = played(server, { PlayCount: was.a4k.PlayCount + 1, PlaybackPositionTicks: HALF_HOUR });
  await h.click('z'); assert.deepEqual(server.states, { a: was.a, a4k: { ...there, Played: false } }); assert.deepEqual(h.toasts, []); assert.equal(h.top(), 'a');
});
test('Catch Up: of a film with two versions, the first gets its place back also when the other can have been watched since', async t => {
  const server = twoVersions({ a: begunAt, a4k: {} }), h = await deck(t, { jf: server.jf }), was = server.states.a;
  await h.click('r'); const there = server.states.a4k = played(server, { PlayCount: 3, PlaybackPositionTicks: HALF_HOUR });
  await h.click('z'); assert.deepEqual(server.states, { a: was, a4k: there }); assert.deepEqual(h.toasts, [STAYS('a')]);
});
for (const [begun, before] of [['untouched', {}], ['begun', begunAt]]) test(`Catch Up: of a film with two versions, the first, ${begun} before the swipe, stays watched when it was played since, and then the other was begun`, async t => {
  const server = twoVersions({ a: before, a4k: {} }), h = await deck(t, { jf: server.jf });
  await h.click('r'); const a = server.states.a = played(server), a4k = server.states.a4k = played(server, { PlayCount: 1, PlaybackPositionTicks: HALF_HOUR });
  await h.click('z'); assert.deepEqual(server.states, { a, a4k: { ...a4k, Played: false } }); assert.deepEqual(h.toasts, [STAYS('a')]);
});
test('Catch Up: a film begun in both of its versions, of which one was only opened since the swipe, is unwatched again and keeps both places', async t => {
  const server = twoVersions({ ...begunIn['both, the other one last'] }), h = await deck(t, { jf: server.jf }), was = { ...server.states };
  await h.click('r'); server.states.a = { ...server.states.a, PlayCount: 2 };
  await h.click('z'); assert.deepEqual(server.states, { a: { ...was.a, PlayCount: 2 }, a4k: was.a4k }); assert.deepEqual(h.toasts, []);
});
test('Catch Up: a film with one version is not asked about versions', async t => {
  const server = keeps({ a: begunAt }), h = await deck(t, { jf: server.jf }), before = h.calls.length;
  await h.click('r'); await h.click('z');
  assert.deepEqual(h.calls.slice(before).filter(call => !call.path.includes('IncludeItemTypes')).map(call => `${call.method ?? 'GET'} ${call.path.split('?')[0]}`), ['GET /GetUtcTime', 'GET /Items', 'POST /UserPlayedItems/a', 'GET /Items', 'POST /UserItems/a/UserData']);
});
test('Catch Up: Rewind right after the swipe of a show with 500 episodes asks at most once and writes once', async t => {
  const server = keeps(Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`e${i}`, {}])), { show: true }), h = await deck(t, { mode: 'Series', jf: server.jf });
  await h.click('r'); const sent = h.calls.length;
  await h.click('z');
  const calls = h.calls.slice(sent); assert.ok(calls.filter(call => call.path.includes('ParentId=')).length <= 1);
  assert.deepEqual(calls.filter(call => call.method).map(call => call.path), ['/UserPlayedItems/show?userId=alice']); assert.ok(Object.values(server.states).every(state => !state.Played));
});
/** A show with 5 seasons of 20 episodes each, `s1e1` to `s5e20`. */
const seasons = (states = {}) => keeps(Object.fromEntries(Array.from({ length: 100 }, (_, i) => `s${1 + Math.floor(i / 20)}e${1 + i % 20}`).map(id => [id, states[id] ?? {}])), { show: true, item: id => ({ SeasonId: id.slice(0, 2) }) });
for (const [what, before, since, singles] of [['one episode was watched since', {}, 's2e7', 19], ['one was watched before', { s2e7: { Played: true, PlayCount: 3, LastPlayedDate: LONG_AGO } }, null, 19]])
  test(`Catch Up: Rewind of a show with 100 episodes, of which ${what}, writes once for each season without it`, async t => {
    const server = seasons(before), h = await deck(t, { mode: 'Series', jf: server.jf }), was = { ...server.states };
    await h.click('r'); if (since) was[since] = server.states[since] = played(server); const sent = h.writes().length;
    await h.click('z'); await settle(); assert.deepEqual(server.states, was); assert.deepEqual(h.toasts, since ? [STAYS('show')] : []);
    const writes = h.writes().slice(sent).map(write => write.split('?')[0]), whole = writes.filter(write => /\/s\d$/.test(write)).sort();
    assert.deepEqual(whole, ['s1', 's3', 's4', 's5'].map(id => `DELETE /UserPlayedItems/${id}`)); assert.equal(writes.length, whole.length + singles);
  });
test('Catch Up: a season that is played while Rewind is at the others is judged again before it is cleared', async t => {
  const server = seasons(), h = await deck(t, { mode: 'Series', jf: server.jf });
  await h.click('r'); const there = { s2e7: played(server), s5e3: played(server, { PlaybackPositionTicks: HALF_HOUR }) }; server.states.s2e7 = there.s2e7;
  server.fail = (path, options) => { if (options?.method === 'DELETE' && path.includes('/s1?')) server.states.s5e3 = there.s5e3; if (!options?.method && path.includes('ParentId=s5')) server.states.s5e3 = there.s5e3; };
  await h.click('z'); await settle();
  assert.deepEqual(server.states.s2e7, there.s2e7); assert.deepEqual(server.states.s5e3, { ...there.s5e3, Played: false }); assert.equal(Object.values(server.states).filter(state => state.Played).length, 1);
});
test('Catch Up: a Rewind by seasons that breaks off has lost nothing, and goes on the next time', async t => {
  const server = seasons({ s3e1: { PlayCount: 1, PlaybackPositionTicks: 5000, LastPlayedDate: LONG_AGO } }), h = await deck(t, { mode: 'Series', jf: server.jf }), was = { ...server.states };
  await h.click('r'); was.s2e7 = server.states.s2e7 = played(server); let left = 6; server.fail = (path, options) => { if (options?.method && !left--) throw new Error('offline'); };
  await h.click('z'); await settle(); assert.deepEqual(h.toasts, [NOT_DONE('show')]);
  for (const [id, state] of Object.entries(server.states)) assert.ok(state.Played || JSON.stringify(state) === JSON.stringify(was[id]), `${id} is marked still, or as before`);
  server.fail = () => {}; await h.click('z'); await settle(); assert.deepEqual(server.states, was); assert.deepEqual(h.toasts, [NOT_DONE('show'), STAYS('show')]);
});
test('Catch Up: what cannot be read is not rewound, and the person is told', async t => {
  const server = keeps({ a: {} }), h = await deck(t, { jf: server.jf }), told = [NOT_DONE('a')];
  await h.click('r'); const there = server.states.a = played(server, { PlaybackPositionTicks: HALF_HOUR }), sent = h.writes().length;
  server.fail = () => { throw new Error('offline'); }; await h.click('z');
  assert.deepEqual(h.writes().slice(sent), []); assert.deepEqual(h.toasts, told); assert.equal(h.top(), 'other');
  server.fail = () => {}; await h.click('z');
  assert.deepEqual(server.states.a, { ...there, Played: false }); assert.deepEqual(h.toasts, told); assert.equal(h.top(), 'a');
});
test('Catch Up: a Rewind that broke off between its two steps for a title without a play date puts it back the next time', async t => {
  const server = keeps({ a: { PlayCount: 1, PlaybackPositionTicks: 5000 } }), h = await deck(t, { jf: server.jf }), before = server.states.a;
  await h.click('r'); server.fail = path => { if (path.includes('/UserData?')) throw new Error('offline'); }; await h.click('z');
  assert.equal(server.states.a.PlaybackPositionTicks, 0); assert.equal(h.toasts.length, 1);
  server.fail = () => {}; await h.click('z'); assert.deepEqual(server.states.a, before); assert.equal(h.toasts.length, 1);
});
for (const [what, unread] of [['is not in the answer', () => []], ['has no play state in it', Id => [{ Id }]]])
  test(`Catch Up: an episode that ${what} is left alone, which is told each time, and the others are rewound`, async t => {
    const server = keeps({ e1: {}, e2: {} }, { show: true }), h = await deck(t, { mode: 'Series', jf: server.jf }), { read } = server;
    await h.click('r'); const there = server.states.e2 = played(server, { PlaybackPositionTicks: HALF_HOUR });
    server.read = () => read().flatMap(item => item.Id === 'e2' ? unread('e2') : [item]); await h.click('z');
    assert.deepEqual(server.states.e2, there); assert.equal(server.states.e1.Played, false);
    const told = [NOT_DONE('show')]; assert.deepEqual(h.toasts, told);
    await h.click('z'); assert.deepEqual(server.states.e2, there); assert.deepEqual(h.toasts, [...told, STAYS('show')]); assert.equal(h.top(), 'show', 'and the swipes before it can be reached');
  });
test('Catch Up: a Rewind that leaves an episode alone has finished, also when nobody knew whether the swipe was saved', async t => {
  let h; const server = keeps({ e1: {}, e2: {} }, { show: true });
  h = await deck(t, { mode: 'Series', jf: async (path, options) => { const answer = await server.jf(path, options); if (options?.method === 'POST') { Object.assign(server.states.e2, { Played: false }); throw noAnswer(h); } return answer; } });
  await h.click('r'); await sleep(15_000); const there = server.states.e2 = played(server, { PlayCount: 1 }); h.toasts.length = 0;
  await h.click('z'); await sleep(15_000);
  assert.deepEqual(server.states.e2, there); assert.equal(server.states.e1.Played, false); assert.deepEqual(h.toasts, [STAYS('show')]); assert.equal(h.top(), 'show');
});
test('Catch Up: Rewind leaves a rating alone that was changed since the swipe', async t => {
  let likes; const h = await deck(t, { jf: async (path, options) => { if (options?.method) { likes = true; return {}; } return { Items: ['a', 'b'].map(id => film(id, { UserData: { ...film(id).UserData, Likes: likes } })) }; } });
  await h.click('u'); likes = false; await h.click('z');
  assert.deepEqual(h.writes(), ['POST /UserItems/a/Rating?userId=alice&likes=true']); assert.equal(h.top(), 'a');
});
test('Catch Up in two tabs: what was dismissed in the other one stays dismissed, and Rewind brings back only its own title', async t => {
  const h = await deck(t), key = 'je-catchup-dismissed-alice:http%3A%2F%2Fone.test%2F', stored = () => JSON.parse(h.window.localStorage.getItem(key)).sort();
  h.window.localStorage.setItem(key, JSON.stringify(['b'])); // the other tab, a moment ago
  await h.click('l'); assert.deepEqual(stored(), ['a', 'b']); assert.equal(h.top(), 'c', 'nor is it offered here again');
  h.window.localStorage.setItem(key, JSON.stringify(['a', 'b', 'x']));
  await h.click('z'); assert.deepEqual(stored(), ['b', 'x']); assert.equal(h.top(), 'a');
});
test('Catch Up in two tabs: a film that was dismissed in the other one stays away when its file is replaced, and Rewind there counts here', async t => {
  const titles = [numbered('a', '603'), numbered('b', '604'), numbered('c', '605')], h = await deck(t, { jf: path => holding(titles)(path) }), key = `${DISMISSED}:numbers`;
  h.window.localStorage.setItem(DISMISSED, JSON.stringify(['b'])); h.window.localStorage.setItem(key, JSON.stringify({ b: 'movie:604' }));
  await h.press('ArrowLeft'); assert.equal(h.top(), 'c');
  assert.deepEqual(JSON.parse(h.window.localStorage.getItem(key)), { b: 'movie:604', a: 'movie:603' });
  // The other tab takes its own back, and this one dismisses one more.
  h.window.localStorage.setItem(DISMISSED, JSON.stringify(['a'])); h.window.localStorage.setItem(key, JSON.stringify({ a: 'movie:603' }));
  await h.press('ArrowLeft'); assert.deepEqual(JSON.parse(h.window.localStorage.getItem(key)), { a: 'movie:603', c: 'movie:605' });
  titles.splice(0, 2, numbered('better a', '603'), numbered('better b', '604'));
  await openAgain(h); assert.equal(h.top(), 'better b');
});
/** A show with two numbered seasons and three specials, one of them begun and one watched, as `specials` says of season 0. */
const withSpecials = (t, specials = [{ Id: 's0', Name: 'Specials', IndexNumber: 0, ChildCount: 3, UserData: { UnplayedItemCount: 2 } }]) => {
  const half = { PlayCount: 1, PlaybackPositionTicks: 5000, LastPlayedDate: LONG_AGO }, seen = { Played: true, PlayCount: 3, LastPlayedDate: LONG_AGO };
  const server = keeps({ s0e1: half, s0e2: seen, s0e3: {}, s1e1: {}, s1e2: {}, s2e1: {}, s2e2: {} }, { show: true, item: id => ({ SeasonId: id.slice(0, 2) }) });
  return deck(t, { mode: 'Series', jf: async (path, options) => {
    if (path.includes('/Seasons?')) return { Items: [...specials, ...[1, 2].map(n => ({ Id: `s${n}`, Name: `Season ${n}`, IndexNumber: n, ChildCount: 2, UserData: { UnplayedItemCount: 2 } }))] };
    const answer = await server.jf(path, options); return path.includes('IncludeItemTypes') ? { Items: answer.Items.map(item => ({ ...item, ChildCount: 3 })) } : answer;
  } }).then(h => ({ ...h, server, button: () => h.document.querySelector('.je-catchup-modal .primary').textContent, tick: n => h.document.querySelectorAll('.je-catchup-grid button')[n - 1].click() }));
};
test('Catch Up: with every numbered season ticked the button says that the specials are marked too, and Rewind brings them back as they were', async t => {
  const h = await withSpecials(t), before = { ...h.server.states };
  await h.click('r'); assert.equal(h.button(), 'Select seasons');
  h.tick(1); assert.equal(h.button(), 'Mark 1 season(s) watched');
  h.tick(2); assert.equal(h.button(), 'Mark 2 season(s) and the specials watched');
  h.tick(1); assert.equal(h.button(), 'Mark 1 season(s) watched', 'it changes as they are ticked');
  h.tick(1); h.tick(2); assert.equal(h.button(), 'Mark 1 season(s) watched'); h.tick(2); assert.equal(h.button(), 'Mark 2 season(s) and the specials watched');
  assert.equal(h.calls.filter(call => call.path.includes('/Seasons?')).length, 1, 'known from what the window reads anyway');
  h.document.querySelector('.je-catchup-modal .primary').click(); await settle();
  assert.deepEqual(h.writes().filter(call => call.includes('/UserPlayedItems/')), ['POST /UserPlayedItems/show?userId=alice']); assert.ok(Object.values(h.server.states).every(state => state.Played));
  await h.click('z'); await settle(); assert.deepEqual(h.server.states, before); assert.deepEqual(h.toasts, []);
});
for (const [what, specials] of [['without specials', []], ['whose specials are all watched', [{ Id: 's0', Name: 'Specials', IndexNumber: 0, ChildCount: 3, UserData: { UnplayedItemCount: 0 } }]], ['whose specials have no file', [{ Id: 's0', Name: 'Specials', IndexNumber: 0 }]]])
  test(`Catch Up: the button says nothing of specials for a show ${what}`, async t => {
    const h = await withSpecials(t, specials); await h.click('r'); h.tick(2);
    assert.equal(h.button(), 'Mark 2 season(s) watched');
  });
