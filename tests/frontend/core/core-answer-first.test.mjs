import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// client/src/core/answer-first.ts: a press is on screen before the server hears of it, and goes away when it did not happen.
const source = createRequire(import.meta.url)('esbuild').buildSync({
  absWorkingDir: fileURLToPath(new URL('../../../', import.meta.url)), bundle: true, write: false, format: 'esm', target: 'es2020', logLevel: 'silent',
  entryPoints: ['client/src/core/answer-first.ts'],
}).outputFiles[0].text;
const { answerFirst, createAnswerFirst } = await import(`data:text/javascript,${encodeURIComponent(source)}`);

/** Everything that hangs on answers already given has run. */
const settled = () => new Promise(resolve => { setImmediate(resolve); });

/** A server that answers when told to, and a screen that shows one state for each thing. */
function page() {
  const sent = [], said = [], reported = [], screen = {}, answers = [], saving = [];
  const presses = createAnswerFirst(text => { said.push(text); }, error => { reported.push(error.message); },
    callOff => { const save = { callOff, end: 'open' }; saving.push(save); return error => { if (save.end === 'open') save.end = error ? 'lost' : 'over'; }; });
  const send = what => { sent.push(what); return new Promise((resolve, reject) => { answers.push({ ok: resolve, no: () => { reject(new Error(`${what}?`)); } }); }); };
  return {
    presses, sent, said, reported, screen, saving,
    /** The server answers the oldest request it has not answered. */
    async server(how) { answers.shift()[how](); await settled(); },
    /** Sets a thing that has one state at a time. */
    set(key, state, more = {}) {
      presses.press({
        key, state,
        show() { const before = screen[key]; screen[key] = state; return () => { screen[key] = before; }; },
        send: () => send(`${key}=${state}`),
        failed: error => `Not done: ${error.message}`,
        ...more
      });
    },
    /** Adds a line to a list: each one counts. */
    add(key, text, more = {}) {
      presses.press({
        key,
        show() { (screen[key] ??= []).push(text); return () => { screen[key] = screen[key].filter(line => line !== text); }; },
        send: () => send(`${key}+${text}`),
        failed: () => `Not written: ${text}`,
        ...more
      });
    }
  };
}

test('the result is on screen before the server has answered, and stays when it says yes', async () => {
  const f = page(), done = [];
  f.set('film', 'approved', { done: () => { done.push(f.presses.unconfirmed('film')); } });
  assert.equal(f.screen.film, 'approved', 'in the press itself');
  assert.deepEqual(f.sent, ['film=approved']);
  assert.equal(f.presses.unconfirmed('film'), 'approved');
  assert.equal(f.presses.busy(), true);
  await f.server('ok');
  assert.equal(f.screen.film, 'approved');
  assert.deepEqual(done, [undefined], 'told once, when nothing is open any more');
  assert.equal(f.presses.busy(), false);
  assert.deepEqual(f.said, []);
});

test('when it did not happen the old state is back before the sentence is said', async () => {
  const f = page();
  f.screen.film = 'pending';
  f.set('film', 'approved', { failed: () => `Not approved, it is ${f.screen.film}` });
  await f.server('no');
  assert.equal(f.screen.film, 'pending');
  assert.deepEqual(f.said, ['Not approved, it is pending']);
  assert.equal(f.presses.unconfirmed('film'), undefined);
  f.set('film', 'approved', { failed: () => null });
  await f.server('no');
  assert.equal(f.said.length, 1, 'null: said another way');
});

test('while a failure is being told the page counts as busy, and is not loaded again under it', async t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const f = page();
  f.set('film', 'approved');
  await f.server('no');
  assert.equal(f.presses.busy(), true);
  t.mock.timers.tick(6000);
  assert.equal(f.presses.busy(), false);
  f.set('film', 'approved');
  await f.server('no');
  f.presses.forget();
  assert.equal(f.presses.busy(), false, 'not for the next person');
});

test('a request that cannot even be made counts as one that failed', async () => {
  const f = page();
  f.set('film', 'approved', { send() { throw new Error('no address'); } });
  await settled();
  assert.equal(f.screen.film, undefined);
  assert.deepEqual(f.said, ['Not done: no address']);
});

test('of many quick presses the first and the last are sent, one after the other', async () => {
  const f = page();
  for (const state of [1, 2, 3, 4, 5]) f.set('stars', state);
  assert.equal(f.screen.stars, 5);
  assert.deepEqual(f.sent, ['stars=1']);
  assert.equal(f.presses.unconfirmed('stars'), 5);
  await f.server('ok');
  assert.deepEqual(f.sent, ['stars=1', 'stars=5']);
  await f.server('ok');
  assert.equal(f.screen.stars, 5);
  assert.equal(f.presses.busy(), false);
});

test('there and back to what is being sent already: nothing more is sent, and a failure still takes all of it back', async () => {
  for (const [answer, shown] of [['ok', true], ['no', false]]) {
    const f = page();
    f.screen.watched = false;
    for (const state of [true, true, false, true]) f.set('watched', state);
    await f.server(answer);
    assert.deepEqual(f.sent, ['watched=true'], answer);
    assert.equal(f.screen.watched, shown, answer);
    assert.equal(f.presses.busy(), answer === 'no', 'a failure is read for a while');
  }
});

test('a failure with a newer press behind it says nothing: the newer one is sent, and only its own failure brings the first state back', async () => {
  const f = page();
  f.screen.stars = 0;
  f.set('stars', 1); f.set('stars', 2);
  await f.server('no');
  assert.equal(f.screen.stars, 2);
  assert.deepEqual(f.said, []);
  assert.deepEqual(f.sent, ['stars=1', 'stars=2']);
  await f.server('no');
  assert.equal(f.screen.stars, 0);
  assert.deepEqual(f.said, ['Not done: stars=2?']);
});

test('after a failure the way back is sent too: the first may have happened all the same', async () => {
  const f = page();
  f.screen.watched = false;
  f.set('watched', true); f.set('watched', false);
  await f.server('no');
  assert.deepEqual(f.sent, ['watched=true', 'watched=false']);
});

test('where each press counts, each is sent, in order, and one that fails takes only itself back', async () => {
  const f = page();
  f.add('talk', 'one'); f.add('talk', 'two'); f.add('talk', 'three');
  assert.deepEqual(f.screen.talk, ['one', 'two', 'three']);
  await f.server('ok'); await f.server('no'); await f.server('ok');
  assert.deepEqual(f.sent, ['talk+one', 'talk+two', 'talk+three']);
  assert.deepEqual(f.screen.talk, ['one', 'three']);
  assert.deepEqual(f.said, ['Not written: two']);
});

test('both kinds on one thing keep their order', async () => {
  const f = page();
  f.set('issue', 'closed'); f.add('issue-talk', 'other thing');
  f.presses.press({ key: 'issue', show: () => () => {}, send: async () => { f.sent.push('comment'); }, failed: () => null });
  f.set('issue', 'open');
  assert.deepEqual(f.sent, ['issue=closed', 'issue-talk+other thing'], 'other things do not wait');
  await f.server('ok');
  assert.deepEqual(f.sent.slice(2), ['comment', 'issue=open']);
});

test('what a feature does with the outcome keeps nothing behind it from being sent, and may press again', async () => {
  const f = page();
  f.set('stars', 1, { done() { throw new Error('broken'); } });
  f.set('stars', 2, { done() { f.set('stars', 3); } });
  await f.server('ok'); await f.server('ok');
  assert.deepEqual(f.reported, ['broken']);
  assert.deepEqual(f.sent, ['stars=1', 'stars=2', 'stars=3']);
  await f.server('ok');
  assert.equal(f.presses.busy(), false);
});

test("signing out hears of the user's own changes: until when each is on its way, and whether it is lost", async () => {
  const f = page(), own = { own: true }, ends = () => f.saving.map(save => save.end);
  f.set('request', 'made');
  await f.server('no');
  assert.deepEqual(ends(), [], 'a request is none of them');
  f.set('guard', true, own); f.set('guard', false, own);
  assert.deepEqual(ends(), ['open']);
  await f.server('no');
  assert.deepEqual(ends(), ['over', 'open'], 'the person wants something else by now');
  await f.server('no');
  assert.deepEqual(ends(), ['over', 'lost']);
  f.add('bookmarks', 'one', { ...own, failed: () => null }); f.add('bookmarks', 'two', { ...own, failed: () => '' });
  await f.server('no'); await f.server('no');
  assert.deepEqual(ends().slice(2), ['lost', 'over'], 'said another way, it is lost all the same; an empty sentence says that it is not');
  f.add('bookmarks', 'three', { ...own, done() { throw new Error('not drawn'); } }); f.add('bookmarks', 'four', own);
  await f.server('ok');
  assert.deepEqual(ends().slice(4), ['over', 'open']);
  const before = f.sent.length;
  f.add('bookmarks', 'five', own);
  f.saving.at(-1).callOff();
  await f.server('ok');
  assert.equal(f.sent.length, before, 'called off: what is left in the line is not sent');
});

test('one that cannot be shown is not sent, and leaves what is on its way alone', async () => {
  const f = page(), broken = { show() { throw new Error('no such card'); } };
  assert.throws(() => f.set('film', 1, broken), /no such card/);
  assert.deepEqual(f.sent, []);
  assert.equal(f.presses.busy(), false);
  f.set('film', 1); f.set('film', 2);
  assert.throws(() => f.set('film', 3, broken), /no such card/);
  assert.equal(f.presses.unconfirmed('film'), 2);
  await f.server('ok');
  await f.server('ok');
  assert.deepEqual(f.sent, ['film=1', 'film=2']);
  assert.equal(f.presses.busy(), false);
});

test('a page that draws with what is unconfirmed draws the new state, with the first press and with each one after it', async () => {
  const f = page(), drawn = [];
  const loaded = 0, draw = () => { drawn.push(f.presses.unconfirmed('stars') ?? loaded); };
  const press = state => { f.set('stars', state, { show() { draw(); return draw; } }); };
  press(1); press(2); press(3);
  assert.deepEqual(drawn, [1, 2, 3]);
  await f.server('ok');
  await f.server('no');
  assert.deepEqual(drawn, [1, 2, 3, 0, 0], 'taken back: nothing is unconfirmed any more');
});

test('the page has one, and nothing of a person is left when another signs in', async () => {
  const toasts = [], callbacks = new Map(), JE = {
    toast: (html, ms) => { toasts.push([html, ms]); },
    session: { onUserChange(name, callback) { callbacks.set(name, callback); } }
  };
  const mine = answerFirst(JE);
  assert.equal(answerFirst(JE), mine);
  assert.equal(JE.core.answerFirst, mine, 'where every script of the page finds it');

  const log = [];
  let refuse;
  const press = (state, send) => mine.press({
    key: 'film', state, show() { log.push(`show ${state}`); return () => { log.push(`back ${state}`); }; }, send,
    done: () => { log.push('done'); }, failed: () => `<b>${state}</b> was not stored`
  });
  press('a', () => new Promise((_resolve, reject) => { refuse = reject; }));
  press('b', async () => { log.push('sent b'); });
  for (const change of callbacks.values()) change();
  assert.equal(mine.unconfirmed('film'), undefined);
  assert.equal(mine.busy(), false);
  refuse(new Error('signed out'));
  await settled();
  assert.deepEqual(log, ['show a', 'show b'], 'not sent, not taken back, not said');
  assert.deepEqual(toasts, []);

  press('c', () => Promise.reject(new Error('no')));
  await settled();
  assert.deepEqual(toasts, [['&lt;b&gt;c&lt;/b&gt; was not stored', 6000]], 'as text, and long enough to be seen');
});

test('somebody else signed in without a word: the press belongs to them, and is followed to its end', async () => {
  const toasts = [], callbacks = [], checked = [];
  let user = 'a', known = 'a';
  const JE = {
    toast: html => { toasts.push(html); },
    session: {
      onUserChange(_name, callback) { callbacks.push(callback); },
      checkNow(reason) { checked.push(reason); if (known !== user) { known = user; for (const change of callbacks) change(); } }
    }
  };
  const mine = answerFirst(JE);
  let shown = false;
  user = 'b';
  mine.press({
    key: 'film', state: true, show() { shown = true; return () => { shown = false; }; },
    // As every request does (host/api-host.ts).
    send() { JE.session.checkNow('api'); return Promise.reject(new Error('no')); }, failed: () => 'Not stored.'
  });
  assert.equal(shown, true);
  await settled();
  assert.equal(shown, false);
  assert.deepEqual(toasts, ['Not stored.']);
  assert.deepEqual(checked, ['answer-first', 'api']);
});
