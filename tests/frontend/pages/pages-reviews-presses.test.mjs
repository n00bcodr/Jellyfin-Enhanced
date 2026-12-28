// Writing, changing and deleting a review shows before the server has answered and touches nothing else; a slow service
// holds back only its own reviews. Answers are held back by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../helpers/harness.mjs';
import { liveFixture } from '../helpers/live.mjs';
import { settle } from '../helpers/runtime/clock.mjs';
import { pressEnter } from '../helpers/window-keys.mjs';

const theirs = { userId: 'other', userName: 'Other', content: 'Theirs', rating: 3 }, mine = { userId: 'user-a', userName: 'Me', content: 'Mine', rating: 4 };

/** A film's page. `hold(part, method)` keeps the requests whose address contains it waiting until the returned function answers. */
async function page(t, { reviews = [theirs], admin = false, critic = 'Fine film', anime = ['Anime'], tmdb = '7', lang, config = {} } = {}) {
  const calls = [], toasts = [], alerts = [], held = new Map(), joined = new Map(), stored = [...reviews], { live, change } = liveFixture();
  const answer = async (url, options, value) => {
    const method = options?.method ?? 'GET';
    calls.push(`${method} ${url.replace(/^http:\/\/jellyfin\.test\/JellyfinEnhanced/, '').replace(/\?.*/, '')}`);
    const now = structuredClone(value());
    for (const [part, gate] of held) {
      if (!url.includes(part) || gate.method !== method) continue;
      const refusal = await gate.promise;
      if (refusal) throw refusal;
    }
    return now;
  };
  let hook;
  const h = createHarness({
    html: '<div id="itemDetailPage"><div class="mediaInfoItems"></div><div class="tagline"></div></div>', url: 'http://jellyfin.test/web/index.html#!/details?id=item',
    apiClient: {
      getItem: async () => ({ Id: 'item', Type: 'Movie', ProviderIds: { ...(tmdb && { Tmdb: tmdb }), ...(anime && { AniList: '5' }) } }),
      getCurrentUser: async () => ({ Id: 'user-a', Name: 'Me', Policy: { IsAdministrator: admin } }),
    },
    JE: {
      pluginConfig: { ShowReviews: true, TmdbEnabled: true, ShowUserReviews: true, ShowAnilistReviews: true, ...config }, live,
      escapeHtml: value => String(value ?? ''), t: (key, params) => params?.count === undefined ? key : `${key}:${params.count}`, icon: () => '', IconName: {}, cdn: { url: () => '/logo' }, toast: message => { toasts.push(message); },
      helpers: {
        onViewPage: fn => { hook = fn; return () => {}; },
        createExternalLink: (href, { className }) => Object.assign(h.document.createElement('a'), { href, className }),
      },
      core: { api: {
        fetch: url => answer(url, null, () => url.includes('/anilist/') ? { Reviews: anime.map(Content => ({ Author: 'Kai', Content, Score: 85 })) }
          : { results: [{ author: 'Critic', content: critic, url: 'https://www.themoviedb.org/review/9' }] }),
        plugin: (url, options) => {
          const ask = () => answer(url, options, () => {
            if (url === '/translate/languages') return { languages: ['de'] };
            if (url === '/translate') return { text: `de:${options.body.text}` };
            return { reviews: stored };
          });
          // Two equal questions are one, unless the second wants the server as it is now (core/api/api.ts).
          if (options?.method || options?.skipCache) return ask();
          if (!joined.has(url)) joined.set(url, ask().finally(() => joined.delete(url)));
          return joined.get(url);
        },
      } },
    },
  });
  t.after(() => h.close());
  if (lang) h.document.documentElement.lang = lang;
  h.window.confirm = () => true;
  h.window.alert = message => { alerts.push(message); };
  h.load('elsewhere/reviews.js');
  const $ = sel => h.document.querySelector(sel), $$ = sel => [...h.document.querySelectorAll(sel)];
  h.JE.initializeReviewsScript();
  return {
    ...h, $, $$, calls, toasts, alerts, stored, change,
    async visit() { await hook(null, $('#itemDetailPage'), h.window.location.hash); await settle(); },
    names: () => $$('.tmdb-review-swipe-container > .tmdb-review-card').map(card => card.querySelector('.tmdb-review-text')?.textContent.trim()),
    hold(part, method = 'GET') {
      const gate = Object.assign(deferred(), { method });
      held.set(part, gate);
      return refusal => { held.delete(part); gate.resolve(refusal); };
    },
    write(text) {
      ($('.je-review-write-btn') ?? $('.je-review-edit-btn')).click();
      $('textarea').value = text;
      $('.je-review-submit-btn').click();
    },
  };
}

test('a review is there in the press: card, number and average, and no other card is touched', async t => {
  const p = await page(t);
  await p.visit();
  const others = p.$$('.tmdb-review-card'), before = p.calls.length, release = p.hold('/reviews/', 'POST');
  p.$('.je-review-write-btn').click();
  p.$('[data-value="5"]').click();
  p.$('textarea').value = ' Loved it ';
  p.$('textarea').focus();
  p.$('.je-review-submit-btn').click();
  assert.deepEqual(p.names(), ['Theirs', 'Loved it', 'Fine film', 'Anime']);
  assert.match(p.$('.je-avg-user-rating-chip').textContent, /8$/);
  assert.deepEqual([p.$('.je-review-form'), p.$('.je-review-write-btn')], [null, null]);
  assert.equal(p.document.activeElement, p.$('.je-review-edit-btn'));
  release();
  await settle();
  assert.deepEqual(p.calls.slice(before), ['POST /reviews/movie/7'], 'nothing is read again');
  assert.deepEqual(p.$$('.tmdb-review-card').filter(card => others.includes(card)), others);
  assert.deepEqual(p.toasts, []);
});

test('a review that was not saved is taken back, and what was written is in the form again, also on a later visit', async t => {
  const p = await page(t);
  await p.visit();
  const release = p.hold('/reviews/', 'POST');
  p.write('A long text');
  assert.deepEqual(p.names().slice(0, 2), ['Theirs', 'A long text']);
  release(new Error('offline'));
  await settle();
  assert.deepEqual(p.names(), ['Theirs', 'Fine film', 'Anime']);
  assert.deepEqual([p.$('textarea').value, p.$('.je-review-form-error').textContent, p.toasts], ['A long text', 'reviews_form_error_save', ['reviews_form_error_save']]);
  assert.match(p.$('.je-avg-user-rating-chip').textContent, /6$/);
  p.$('.tmdb-reviews-section').replaceWith('');
  await p.visit();
  p.$('.je-review-write-btn').click();
  assert.equal(p.$('textarea').value, 'A long text');
  p.$('.je-review-cancel-btn').click();
  p.$('.je-review-write-btn').click();
  assert.equal(p.$('textarea').value, '', 'thrown away with Cancel');
});

for (const reviews of [[theirs], [mine]]) {
  test(`after a refused save the focus is on Save in the form, ${reviews[0] === mine ? 'also over an older review' : 'where the first review was'}, and stays with whoever has gone on`, async t => {
    const p = await page(t, { reviews });
    await p.visit();
    for (const hasGoneOn of [false, true]) {
      const release = p.hold('/reviews/', 'POST');
      (p.$('.je-review-write-btn') ?? p.$('.je-review-edit-btn')).click();
      p.$('textarea').value = 'A long text';
      p.$('.je-review-submit-btn').focus();
      p.$('.je-review-submit-btn').click();
      assert.equal(p.document.activeElement, p.$('.je-review-edit-btn'));
      if (hasGoneOn) p.$('summary').focus();
      release(new Error('offline'));
      await settle();
      assert.equal(p.document.activeElement, p.$(hasGoneOn ? 'summary' : '.je-review-submit-btn'));
      p.$('.je-review-cancel-btn').click();
    }
  });
}

test('after a refused deletion the focus is on the review that is back, also once the message is closed', async t => {
  const p = await page(t, { reviews: [mine] }), closed = [];
  p.window.Dashboard = { confirm: (_text, _title, answer) => answer(true), alert: ({ callback }) => { p.document.activeElement.blur(); closed.push(callback); } };
  await p.visit();
  p.expectConsoleError('Reviews: Delete failed');
  const release = p.hold('/reviews/', 'DELETE');
  p.$('.je-review-delete-btn').focus();
  p.$('.je-review-delete-btn').click();
  await settle();
  assert.equal(p.document.activeElement, p.$('.je-review-write-btn'));
  release({ status: 500, message: 'disk full' });
  await settle();
  assert.equal(closed.length, 1);
  closed[0]();
  assert.equal(p.document.activeElement, p.$('.je-review-edit-btn'));
});

test('reviews that are read again leave the focus on the control it was on', async t => {
  const p = await page(t, { reviews: [theirs, mine] });
  await p.visit();
  const edit = p.$('.je-review-edit-btn');
  edit.focus();
  p.change({ answers: true });
  await settle();
  assert.notEqual(p.$('.je-review-edit-btn'), edit, 'drawn anew');
  assert.equal(p.document.activeElement, p.$('.je-review-edit-btn'));
});

test('reviews that are read again leave the focus on the link of a service\'s review, also when that service is second this time', async t => {
  const p = await page(t);
  const first = p.hold('/anilist/');
  await p.visit(); first(); await settle();
  const link = () => p.$('a[href="https://www.themoviedb.org/review/9"]'), before = link();
  before.focus();
  const release = p.hold('/tmdb/');
  p.change({ answers: true });
  await settle(); release(); await settle();
  assert.notEqual(link(), before, 'drawn anew');
  assert.equal(p.document.activeElement, link());
});

for (const [reviews, next] of [[[theirs], '.je-review-write-btn'], [[mine], '.je-review-edit-btn']]) {
  test(`Cancel in the form leaves the focus on ${next}`, async t => {
    const p = await page(t, { reviews });
    await p.visit();
    p.$(next).click();
    p.$('.je-review-cancel-btn').focus();
    p.$('.je-review-cancel-btn').click();
    assert.equal(p.$('.je-review-form'), null);
    assert.equal(p.document.activeElement, p.$(next));
  });
}

test('a refused save does not scroll the page back for whoever has scrolled on', async t => {
  const p = await page(t);
  await p.visit();
  const release = p.hold('/reviews/', 'POST'), focus = p.window.HTMLElement.prototype.focus, scrolled = [];
  p.write('A long text');
  p.$('.je-review-edit-btn').focus();
  t.mock.method(p.window.HTMLElement.prototype, 'focus', function(options) { if (!options?.preventScroll) scrolled.push(this.className); return focus.call(this, options); });
  release(new Error('offline'));
  await settle();
  assert.equal(p.document.activeElement, p.$('.je-review-submit-btn'));
  assert.deepEqual(scrolled, []);
});

test('after a review the next title does not ask past the answer that came with its page', async t => {
  const p = await page(t);
  await p.visit();
  const { plugin } = p.JE.core.api, asked = [];
  p.JE.core.api.plugin = (url, options) => { if (!options?.method) asked.push([url, !!options?.skipCache]); return plugin(url, options); };
  p.write('Mine');
  await settle();
  p.window.ApiClient.getItem = async () => ({ Id: 'next', Type: 'Movie', ProviderIds: { Tmdb: '8' } });
  p.window.location.hash = '#!/details?id=next';
  await p.visit();
  p.window.ApiClient.getItem = async () => ({ Id: 'item', Type: 'Movie', ProviderIds: { Tmdb: '7' } });
  p.window.location.hash = '#!/details?id=item';
  await p.visit();
  assert.deepEqual(asked.filter(([url]) => url.includes('/reviews/')), [['/reviews/movie/8', false], ['/reviews/movie/7', true]]);
});

test('changed twice in a row, both are sent in order, and a first one that fails says nothing', async t => {
  const p = await page(t, { reviews: [mine] });
  await p.visit();
  const posts = () => p.calls.filter(call => call.startsWith('POST')).length, release = p.hold('/reviews/', 'POST');
  p.write('second');
  p.write('third');
  assert.deepEqual([p.names()[0], posts()], ['third', 1]);
  release(new Error('busy'));
  await settle();
  assert.deepEqual([posts(), p.names()[0], p.toasts, p.$('.je-review-form')], [2, 'third', [], null]);
});

test('a second change that fails after one that was saved says so, and gives back what was written', async t => {
  const p = await page(t);
  await p.visit();
  p.write('first');
  await settle();
  const release = p.hold('/reviews/', 'POST');
  p.write('second');
  release(new Error('offline'));
  await settle();
  assert.deepEqual([p.names()[1], p.$('textarea')?.value, p.toasts], ['first', 'second', ['reviews_form_error_save']]);
});

test('a review begun while the old one is being deleted stays when that fails', async t => {
  const p = await page(t, { reviews: [mine] });
  await p.visit();
  p.expectConsoleError('Reviews: Delete failed');
  const release = p.hold('/reviews/', 'DELETE');
  p.$('.je-review-delete-btn').click();
  await settle();
  p.$('.je-review-write-btn').click();
  p.$('textarea').value = 'New text';
  release({ status: 500, message: 'disk full' });
  await settle();
  assert.deepEqual([p.names()[0], p.$('textarea')?.value, p.alerts.length], ['Mine', 'New text', 1]);
});

test('ten reviews of one service leave room for those of the other, whoever answers first', async t => {
  const anime = Array.from({ length: 10 }, (_, i) => `Anime ${i}`), p = await page(t, { reviews: [], anime }), release = p.hold('/tmdb/');
  await p.visit();
  assert.deepEqual([p.names(), p.$('summary').textContent.includes(':… ')], [anime.slice(0, 5), true], 'a number that is not the last one is not said');
  release();
  await settle();
  assert.deepEqual([p.names(), p.$('summary').textContent.includes(':11 ')], [[...anime.slice(0, 5), 'Fine film', ...anime.slice(5, 9)], true]);
});

test('no number is said before a service that is still to answer, and an answer on a hidden page is not lost', async t => {
  const p = await page(t, { anime: null }), release = p.hold('/tmdb/'), number = () => /:(\S+)/.exec(p.$('summary').textContent)[1];
  await p.visit();
  assert.deepEqual([p.names(), number()], [['Theirs'], '…']);
  const there = p.window.location.hash;
  p.$('#itemDetailPage').classList.add('hide');
  p.window.location.hash = '#!/home';
  release();
  await settle();
  p.$('#itemDetailPage').classList.remove('hide');
  p.window.location.hash = there;
  await p.visit();
  assert.deepEqual([p.names(), number()], [['Theirs', 'Fine film'], '2']);
});

test('a page drawn anew while a review is being saved keeps it, though the server\'s list does not have it yet', async t => {
  const p = await page(t);
  await p.visit();
  const release = p.hold('/reviews/', 'POST');
  p.write('Mine now');
  p.change({ answers: true });
  await settle();
  assert.deepEqual(p.names(), ['Theirs', 'Mine now', 'Fine film', 'Anime']);
  release();
  await settle();
  p.change({ answers: true });
  await settle();
  assert.deepEqual(p.names(), ['Theirs', 'Fine film', 'Anime'], 'taken away elsewhere: the list is right again');
});

for (const admin of [false, true]) {
  test(`${admin ? 'somebody else\'s review an administrator deletes' : 'a deleted review'} is gone after the question, and back when it was refused`, async t => {
    const p = await page(t, { admin, reviews: [admin ? theirs : mine] });
    await p.visit();
    p.expectConsoleError('Reviews: Delete failed');
    const release = p.hold('/reviews/', 'DELETE');
    p.$('.je-review-delete-btn').click();
    await settle();
    assert.deepEqual([p.names(), p.$('.je-avg-user-rating-chip')], [['Fine film', 'Anime'], null]);
    release({ status: 500, message: 'disk full' });
    await settle();
    assert.deepEqual([p.names(), p.alerts.length], [[admin ? 'Theirs' : 'Mine', 'Fine film', 'Anime'], 1]);
  });
}

test('a list that was asked for before a review was saved does not take it away again', async t => {
  const p = await page(t);
  await p.visit();
  const answer = p.hold('/reviews/'); p.change({ answers: true }); await settle();
  p.write('Mine'); p.stored.push(mine); await settle();
  p.change({ answers: true }); await settle();
  answer(); await settle();
  assert.deepEqual(p.names().filter(name => /Theirs|Mine/.test(name)).sort(), ['Mine', 'Theirs']);
});

test('a service that does not answer holds back only its own reviews, and they join at the end', async t => {
  const p = await page(t), release = p.hold('/anilist/');
  await p.visit();
  assert.deepEqual(p.names(), ['Theirs', 'Fine film']);
  assert.match(p.$('summary').textContent, /reviews_title/);
  const before = p.$$('.tmdb-review-card'), write = p.$('.je-review-write-btn');
  write.focus();
  release();
  await settle();
  assert.equal(p.document.activeElement, write, 'a remote stays where it was');
  assert.deepEqual(p.names(), ['Theirs', 'Fine film', 'Anime']);
  assert.deepEqual(p.$$('.tmdb-review-card').slice(0, 2), before);
});

test('a review with links is translated with both requests at once', async t => {
  const p = await page(t, { lang: 'de', reviews: [], critic: 'See [the trailer](https://example.com/x)',
    config: { ShowAnilistReviews: false, ReviewTranslationEnabled: true, ReviewTranslationServer: true } });
  await p.visit();
  const release = p.hold('/translate', 'POST');
  p.$('.je-review-translate').click();
  await settle();
  assert.equal(p.calls.filter(call => call === 'POST /translate').length, 2);
  release();
  await settle();
  assert.match(p.$('.tmdb-review-text').textContent, /^de:See/);
});

/** From here on the server keeps what is sent, and refuses (409) what was made from another review than the one it has. Returns what it was sent. */
function keeps(p) {
  const { plugin } = p.JE.core.api, sent = []; let saves = 0;
  p.JE.core.api.plugin = async (url, options) => {
    const answer = await plugin(url, options), [, userId] = /^\/reviews\/admin\/(\w+)\//.exec(url) ?? [null, 'user-a'];
    if (!options?.method || !url.startsWith('/reviews/')) return answer;
    const { madeFrom, ...review } = options.body ?? { madeFrom: options.headers?.['X-JE-Made-From'] }, own = p.stored.filter(one => one.userId.toLowerCase() === userId);
    const at = p.stored.indexOf((options.method === 'DELETE' && own.find(one => one.updatedAt === madeFrom)) || (own.find(one => one.userId === userId) ?? own[0]));
    const refused = madeFrom !== undefined && madeFrom !== (p.stored[at]?.updatedAt ?? '');
    sent.push(`${options.method}${refused ? ' refused' : ''}`);
    if (refused) throw { status: 409, message: 'HTTP 409', responseJSON: { message: 'Changed elsewhere' } };
    const updatedAt = `save ${++saves}`;
    p.stored.splice(at < 0 ? p.stored.length : at, at < 0 ? 0 : 1, ...options.method === 'POST' ? [{ userId: p.stored[at]?.userId ?? userId, userName: 'Me', ...review, updatedAt }] : []);
    return { success: true, updatedAt };
  };
  return sent;
}
const dated = { ...mine, updatedAt: 'here' }, rewritten = { ...mine, content: 'Rewritten on the phone', updatedAt: 'phone' };
const kept = p => p.stored.map(review => `${review.content} ${review.rating}`);

for (const [changed, elsewhere, change, stored] of [
  ['the stars', { content: 'Rewritten on the phone' }, p => p.$('[data-value="5"]').click(), 'Rewritten on the phone 5'],
  ['the text', { rating: 2 }, p => { p.$('textarea').value = 'Written here'; }, 'Written here 2'],
]) test(`only ${changed} changed in the form: what another device saved meanwhile stays`, async t => {
  const p = await page(t, { reviews: [dated] }); keeps(p);
  await p.visit();
  p.$('.je-review-edit-btn').click();
  p.stored.splice(0, 1, { ...dated, ...elsewhere, updatedAt: 'phone' });
  change(p);
  p.$('.je-review-submit-btn').click(); await settle();
  assert.deepEqual([kept(p), p.names()[0], p.toasts], [[stored], stored.slice(0, -2), []]);
});

for (const [when, begun, elsewhere, write] of [
  ['the text was changed on both sides', [dated], [rewritten], p => { p.$('textarea').value = 'Written here'; }],
  ['a first review was written on both sides', [], [rewritten], p => { p.$('textarea').value = 'Written here'; }],
  ['the review was deleted on another device', [dated], [], p => { p.$('[data-value="5"]').click(); }],
]) test(`${when}: nothing is replaced without a word, what was written is in the form, and Save then saves it`, async t => {
  const p = await page(t, { reviews: begun }); keeps(p);
  await p.visit();
  (p.$('.je-review-edit-btn') ?? p.$('.je-review-write-btn')).click();
  write(p);
  const text = p.$('textarea').value;
  p.stored.splice(0, 1, ...elsewhere);
  p.$('.je-review-submit-btn').click(); await settle();
  assert.deepEqual(p.stored, elsewhere);
  assert.deepEqual([p.names(), p.$('textarea')?.value, p.toasts], [[...elsewhere.map(review => review.content), 'Fine film', 'Anime'], text, ['reviews_form_error_save']]);
  p.$('.je-review-submit-btn').click(); await settle();
  assert.deepEqual([p.stored.map(review => review.content), p.names()[0], p.toasts.length], [[text], text, 1]);
});

test('after both sides changed the text, the whole newer review is above what was typed and has the focus, not Save', async t => {
  const long = `${'Rewritten on the phone. '.repeat(40)}The end.`, p = await page(t, { reviews: [dated] }); keeps(p);
  await p.visit();
  p.$('.je-review-edit-btn').click(); p.$('textarea').value = 'Written here';
  p.stored.splice(0, 1, { ...rewritten, content: long, rating: 2 });
  p.$('.je-review-submit-btn').focus(); p.$('.je-review-submit-btn').click(); await settle();
  const reads = () => {
    const newer = p.$('.je-review-form .je-review-newer');
    assert.equal(newer?.textContent.trim(), long);
    assert.ok(newer.compareDocumentPosition(p.$('textarea')) & p.window.Node.DOCUMENT_POSITION_FOLLOWING, 'before the text field and Save');
    assert.deepEqual([p.$('textarea').value, p.$('.je-review-form .je-review-edit-btn'), p.$('.je-review-form .je-review-delete-btn')], ['Written here', null, null]);
    assert.ok(newer.matches('.focusable[tabindex="0"]'), 'a TV remote stops there');
    return newer;
  };
  assert.equal(p.document.activeElement, reads());
  // Opened again on a later visit it is there too.
  p.$('.tmdb-reviews-section').replaceWith('');
  await p.visit();
  p.$('.je-review-edit-btn').click(); reads();
  const release = p.hold('/reviews/', 'POST');
  p.$('.je-review-submit-btn').click(); release(new Error('offline')); await settle();
  assert.deepEqual([p.$('.je-review-newer'), p.document.activeElement], [null, p.$('.je-review-submit-btn')], 'whoever has replaced it goes on from Save');
  p.$('.je-review-submit-btn').click(); await settle();
  assert.deepEqual(kept(p), ['Written here 2'], 'the stars were not changed here');
});

test('a newer review of stars alone can be read before Save replaces it, too', async t => {
  const p = await page(t, { reviews: [dated] }); keeps(p);
  await p.visit();
  p.$('.je-review-edit-btn').click(); p.$('textarea').value = 'Written here';
  p.stored.splice(0, 1, { ...rewritten, content: '', rating: 2 });
  p.$('.je-review-submit-btn').click(); await settle();
  assert.match(p.document.activeElement.className, /je-review-newer/);
  assert.ok(p.$('.je-review-form .je-review-newer .je-user-review-rating'));
});

test('a review that was not saved does not replace the one another device saved before the next try', async t => {
  const p = await page(t, { reviews: [dated] }); keeps(p);
  await p.visit();
  const release = p.hold('/reviews/', 'POST');
  p.write('Written here'); release(new Error('offline')); await settle();
  p.stored.splice(0, 1, rewritten);
  p.$('.tmdb-reviews-section').replaceWith('');
  await p.visit();
  p.$('.je-review-edit-btn').click();
  assert.equal(p.$('textarea').value, 'Written here');
  p.$('.je-review-submit-btn').click(); await settle();
  assert.deepEqual([p.stored, p.names()[0], p.$('textarea')?.value], [[rewritten], 'Rewritten on the phone', 'Written here']);
});

test('changes made one after the other on this page are not taken for another device\'s', async t => {
  const p = await page(t, { reviews: [dated] }), sent = keeps(p);
  await p.visit();
  const release = p.hold('/reviews/', 'POST');
  p.write('second'); p.write('third'); release(); await settle();
  // A list from before the next save, which comes after it.
  const answer = p.hold('/reviews/'); p.change({ answers: true }); await settle();
  p.write('fourth'); await settle(); answer(); await settle();
  p.write('fifth'); await settle();
  const deleted = p.hold('/reviews/', 'DELETE');
  p.$('.je-review-delete-btn').click(); await settle(); p.write('sixth'); deleted(); await settle();
  assert.deepEqual([sent, p.names()[0], p.toasts, p.alerts], [['POST', 'POST', 'POST', 'POST', 'DELETE', 'POST'], 'sixth', [], []]);
});

test('stars given while a text was on its way that another device was faster than are the ones the card shows', async t => {
  const p = await page(t, { reviews: [dated] }), sent = keeps(p);
  await p.visit();
  p.stored.splice(0, 1, rewritten);
  const release = p.hold('/reviews/', 'POST');
  p.write('Written here');
  p.$('.je-review-edit-btn').click(); p.$('textarea').value = 'Mine'; p.$('[data-value="5"]').click(); p.$('.je-review-submit-btn').click();
  release(); await settle();
  assert.deepEqual([sent, kept(p), p.names()[0]], [['POST refused', 'POST'], ['Rewritten on the phone 5'], 'Rewritten on the phone']);
  assert.match(p.$('.je-avg-user-rating-chip').textContent, /10$/);
});

for (const admin of [false, true]) test(`${admin ? 'an administrator' : 'somebody'} who deletes a review that was rewritten elsewhere meanwhile is told, and sees the new one`, async t => {
  const userId = admin ? 'other' : 'user-a', p = await page(t, { admin, reviews: [{ ...dated, userId }] }), sent = keeps(p);
  await p.visit();
  p.expectConsoleError('Reviews: Delete failed');
  // Jellyfin's message box is a step in the history: the page hears that it is shown, as after a visit.
  p.window.alert = message => { p.alerts.push(message); void p.visit(); };
  p.stored.splice(0, 1, { ...rewritten, userId });
  p.$('.je-review-delete-btn').click(); await settle();
  assert.deepEqual([kept(p), p.names()[0], p.alerts], [['Rewritten on the phone 4'], 'Rewritten on the phone', ['Delete failed\n\nCould not delete the review: The review changed in another tab or on another device']]);
  p.$('.je-review-delete-btn').click(); await settle();
  assert.deepEqual([p.stored, sent], [[], ['DELETE refused', 'DELETE']]);
});

test('a review an administrator deletes that was gone already leaves the page once they are told', async t => {
  const p = await page(t, { admin: true });
  await p.visit();
  p.expectConsoleError('Reviews: Delete failed');
  // Jellyfin's message box is a step in the history: the page hears that it is shown, as after a visit.
  p.window.alert = message => { p.alerts.push(message); void p.visit(); };
  p.stored.splice(0, 1);
  const release = p.hold('/reviews/admin/', 'DELETE');
  p.$('.je-review-admin-delete-btn').click(); await settle(); release({ status: 404 }); await settle();
  assert.equal(p.alerts.length, 1);
  assert.deepEqual(p.names(), ['Fine film', 'Anime']);
});

for (const saved of ['before that save has ended', 'after it']) test(`a form opened while a save is on its way does not take back what another device wrote (saved ${saved})`, async t => {
  const p = await page(t, { reviews: [dated] }); keeps(p);
  await p.visit();
  p.stored.splice(0, 1, rewritten);
  const release = p.hold('/reviews/', 'POST'), rate = stars => { p.$(`[data-value="${stars}"]`).click(); p.$('.je-review-submit-btn').click(); };
  p.$('.je-review-edit-btn').click(); rate(5);
  p.$('.je-review-edit-btn').click();
  assert.equal(p.$('textarea').value, 'Mine', 'the page does not know of the other device yet');
  if (saved === 'after it') { release(); await settle(); rate(3); } else { rate(3); release(); }
  await settle();
  assert.deepEqual([kept(p), p.names()[0], p.toasts], [['Rewritten on the phone 3'], 'Rewritten on the phone', []]);
});

test('a form opened while a save is on its way that then fails still says all that was changed', async t => {
  const p = await page(t, { reviews: [dated] }); keeps(p);
  await p.visit();
  const release = p.hold('/reviews/', 'POST');
  p.$('.je-review-edit-btn').click(); p.$('[data-value="5"]').click(); p.$('.je-review-submit-btn').click();
  p.$('.je-review-edit-btn').click();
  p.stored.splice(0, 1, rewritten);
  release(new Error('offline')); await settle();
  p.$('.je-review-submit-btn').click(); await settle();
  assert.deepEqual([kept(p), p.names()[0]], [['Rewritten on the phone 5'], 'Rewritten on the phone']);
});

for (const answered of ['before that save has ended', 'after it']) test(`a review is not deleted for another text than the one Delete was pressed at (question answered ${answered})`, async t => {
  const p = await page(t, { reviews: [dated] }), sent = keeps(p); let yes;
  p.window.Dashboard = { confirm: (message, title, answer) => { yes = () => answer(true); } };
  p.expectConsoleError('Reviews: Delete failed');
  await p.visit();
  p.stored.splice(0, 1, rewritten);
  const release = p.hold('/reviews/', 'POST');
  p.$('.je-review-edit-btn').click(); p.$('[data-value="5"]').click(); p.$('.je-review-submit-btn').click();
  p.$('.je-review-delete-btn').click();
  if (answered === 'after it') { release(); await settle(); yes(); } else { yes(); await settle(); release(); }
  await settle();
  assert.deepEqual([kept(p), p.names()[0], p.alerts.length, sent.filter(request => request.startsWith('DELETE'))], [['Rewritten on the phone 5'], 'Rewritten on the phone', 1, []]);
  p.$('.je-review-delete-btn').click(); yes(); await settle();
  assert.deepEqual([kept(p), p.names()[0], p.alerts.length], [[], 'Fine film', 1]);
});

for (const [left, begin] of [['open', () => {}], ['back after a save that failed', async p => {
  const release = p.hold('/reviews/', 'POST');
  p.$('.je-review-submit-btn').click(); release(new Error('offline')); await settle();
}]]) test(`whoever deletes their review with a form begun (${left}) can still save what is in it`, async t => {
  const p = await page(t, { reviews: [dated] }); keeps(p);
  await p.visit();
  p.$('.je-review-edit-btn').click(); p.$('textarea').value = 'Written here';
  await begin(p);
  p.$('.je-review-delete-btn').click(); await settle();
  assert.deepEqual(kept(p), []);
  const toasts = p.toasts.length;
  p.$('.je-review-submit-btn').click(); await settle();
  assert.deepEqual([kept(p), p.names()[0], p.toasts.length], [['Written here 4'], 'Written here', toasts]);
});

for (const [what, begun, first, second, stored] of [
  ['the old stars', [dated], p => p.$('[data-value="5"]').click(), p => p.$('[data-value="4"]').click(), 'Mine 4'],
  ['the old text', [dated], p => { p.$('textarea').value = 'Written here'; }, p => { p.$('textarea').value = 'Mine'; }, 'Mine 4'],
  ['the old stars of three tries', [dated], p => p.$('[data-value="5"]').click(), async p => {
    p.$('[data-value="3"]').click(); const release = p.hold('/reviews/', 'POST'); p.$('.je-review-submit-btn').click(); release(new Error('offline')); await settle();
    p.$('[data-value="4"]').click();
  }, 'Mine 4'],
  ['other stars for a first review', [], p => { p.$('textarea').value = 'Written here'; p.$('[data-value="5"]').click(); }, p => p.$('[data-value="4"]').click(), 'Written here 4'],
]) test(`after a save that arrived and was not answered, ${what} count as a change`, async t => {
  const p = await page(t, { reviews: begun }); keeps(p);
  await p.visit();
  const { plugin } = p.JE.core.api; let lost = false;
  p.JE.core.api.plugin = async (url, options) => { const answer = await plugin(url, options); if (options?.method === 'POST' && !lost) { lost = true; throw new Error('No answer'); } return answer; };
  (p.$('.je-review-edit-btn') ?? p.$('.je-review-write-btn')).click(); first(p); p.$('.je-review-submit-btn').click(); await settle();
  const toasts = 1 + (what.includes('three') ? 1 : 0);
  await second(p); p.$('.je-review-submit-btn').click(); await settle();
  assert.deepEqual([kept(p), p.names()[0], p.toasts.length, p.$('.je-review-form')], [[stored], stored.slice(0, -2), toasts, null]);
});

test('a text taken back after a save without an answer does not replace the one another device wrote since', async t => {
  const p = await page(t, { reviews: [dated] }); keeps(p);
  await p.visit();
  const release = p.hold('/reviews/', 'POST');
  p.write('Written here'); release(new Error('offline')); await settle();
  p.stored.splice(0, 1, rewritten);
  p.$('textarea').value = 'Mine'; p.$('.je-review-submit-btn').click(); await settle();
  assert.deepEqual([kept(p), p.$('.je-review-newer')?.textContent.trim(), p.$('textarea')?.value], [['Rewritten on the phone 4'], 'Rewritten on the phone', 'Mine']);
});

const upper = { ...dated, userId: 'USER-A', content: 'Upper', updatedAt: 'upper' };
test('a review that an older version stored under another spelling of the id is the person\'s own, and is changed and deleted', async t => {
  const p = await page(t, { reviews: [upper] }); keeps(p);
  await p.visit();
  assert.equal(p.$('.je-review-write-btn'), null);
  p.$('.je-review-edit-btn').click(); p.$('[data-value="5"]').click(); p.$('.je-review-submit-btn').click(); await settle();
  assert.deepEqual([kept(p), p.names()[0], p.toasts], [['Upper 5'], 'Upper', []]);
  p.$('.je-review-delete-btn').click(); await settle();
  assert.deepEqual([kept(p), p.names()[0], p.alerts], [[], 'Fine film', []]);
});

test('of a person\'s two reviews under two spellings the page changes the one the server does, and leaves the other', async t => {
  const p = await page(t, { reviews: [upper, dated] }); keeps(p);
  await p.visit();
  p.write('Changed'); await settle();
  assert.deepEqual([kept(p), p.names().slice(0, 2), p.toasts], [['Upper 4', 'Changed 4'], ['Upper', 'Changed'], []]);
  p.$('.je-review-delete-btn').click(); await settle();
  assert.deepEqual([kept(p), p.names()[0], p.alerts], [['Changed 4'], 'Changed', []]);
});

test('the reviews of an anime that only AniList knows go when AniList is switched off', async t => {
  const p = await page(t, { tmdb: null });
  await p.visit();
  assert.deepEqual(p.names(), ['Anime']);
  p.JE.pluginConfig.ShowAnilistReviews = false; p.change({ config: ['ShowAnilistReviews'] }); await settle();
  assert.equal(p.$('.tmdb-reviews-section'), null);
});

for (const button of ['cancel', 'submit', 'write']) test(`a list left out because somebody had begun to write is read again once the form is closed with ${button}`, async t => {
  const p = await page(t);
  await p.visit();
  // The administrator hides the reviews of hidden users, and the form is opened while the page asks for the new list.
  p.stored.splice(0, 1);
  const release = p.hold('/reviews/'); p.change({ answers: true }); await settle();
  p.$('.je-review-write-btn').click(); p.$('textarea').value = 'Mine now'; release(); await settle();
  assert.deepEqual([p.names()[0], p.$('textarea').value], ['Theirs', 'Mine now'], 'nobody is disturbed while writing');
  p.$(`.je-review-${button}-btn`).click(); await settle();
  assert.deepEqual(p.names(), [...button === 'submit' ? ['Mine now'] : [], 'Fine film', 'Anime']);
});

const LONG = 'A long story. '.repeat(60);
test('a long review is opened and closed with the keyboard or the remote, which stays on its button', async t => {
  const p = await page(t, { reviews: [], critic: LONG, config: { ShowAnilistReviews: false } });
  await p.visit();
  const text = p.$('.tmdb-review-text'), toggle = () => p.$('.tmdb-review-toggle');
  const shows = label => { assert.equal(toggle().textContent, label); assert.equal(text.textContent.length > 700, label === 'reviews_read_less', label); };
  toggle().focus();
  assert.equal(p.document.activeElement, toggle(), 'it can have the focus');
  for (const label of ['reviews_read_less', 'reviews_read_more']) {
    pressEnter(p);
    shows(label);
    assert.equal(p.document.activeElement, toggle(), label);
    pressEnter(p, true);
    shows(label); // OK held a moment too long is one press
  }
  // Pressed while something else has the focus: that keeps it.
  p.$('.je-review-write-btn').focus();
  toggle().click();
  assert.equal(p.document.activeElement, p.$('.je-review-write-btn'));
});

test('a review is translated with the keyboard or the remote, and whoever went on to its other button stays there', async t => {
  const p = await page(t, { lang: 'de', reviews: [], critic: LONG, config: { ShowAnilistReviews: false, ReviewTranslationEnabled: true, ReviewTranslationServer: true } });
  await p.visit();
  const release = p.hold('/translate', 'POST'), isGerman = () => p.$('.tmdb-review-text').textContent.startsWith('de:');
  p.$('.je-review-translate').focus();
  assert.equal(p.document.activeElement, p.$('.je-review-translate'), 'it can have the focus');
  pressEnter(p);
  p.$('.tmdb-review-toggle').focus();
  release();
  await settle();
  assert.equal(isGerman(), true);
  assert.equal(p.document.activeElement, p.$('.tmdb-review-toggle'));
  p.$('.je-review-translate').focus();
  pressEnter(p);
  assert.equal(isGerman(), false);
  pressEnter(p, true);
  assert.equal(isGerman(), false, 'OK held a moment too long is one press');
});

test('whoever is on "Read more" when a translation so short comes that it needs none goes on from the button that translates', async t => {
  const p = await page(t, { lang: 'de', reviews: [], critic: LONG, config: { ShowAnilistReviews: false, ReviewTranslationEnabled: true, ReviewTranslationServer: true } });
  const { plugin } = p.JE.core.api; p.JE.core.api.plugin = async (url, options) => { const answer = await plugin(url, options); return url === '/translate' ? { text: 'Kurz' } : answer; };
  await p.visit();
  const release = p.hold('/translate', 'POST');
  p.$('.je-review-translate').click(); p.$('.tmdb-review-toggle').focus();
  release(); await settle();
  assert.equal(p.$('.tmdb-review-text').textContent, 'Kurz'); assert.equal(p.$('.tmdb-review-toggle'), null);
  assert.equal(p.document.activeElement, p.$('.je-review-translate'));
});

test('on a TV Up and Down read an opened review to its end before they move the focus on', async t => {
  const p = await page(t, { reviews: [], critic: LONG, config: { ShowAnilistReviews: false } });
  await p.visit();
  const layout = p.document.documentElement.classList;
  let top = 0;
  Object.defineProperties(p.window.HTMLElement.prototype, { clientHeight: { value: 400 }, scrollTop: { get: () => top, set: value => { top = Math.max(0, Math.min(500, value)); } } });
  /** Whether each press was used up (Jellyfin moves the focus with one that was not), and how far the text is read. */
  const read = (...keys) => keys.map(key => {
    const event = new p.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    p.$('.tmdb-review-toggle').dispatchEvent(event);
    return [event.defaultPrevented, top];
  });
  layout.add('layout-tv');
  assert.deepEqual(read('ArrowDown'), [[false, 0]], 'a closed one has no more to read');
  p.$('.tmdb-review-toggle').click();
  assert.deepEqual(read('ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowRight'), [[false, 0], [true, 300], [true, 500], [false, 500], [false, 500]]);
  assert.deepEqual(read('ArrowUp', 'ArrowUp', 'ArrowUp'), [[true, 200], [true, 0], [false, 0]]);
  /** Up and Down as Jellyfin passes a game controller's on: a plain event with the arrow's code and a name of its own; the Xbox app sends codes of its own. */
  const steer = (...presses) => presses.map(([keyCode, key]) => {
    const event = Object.assign(new p.window.Event('keydown', { bubbles: true, cancelable: true }), { key, keyCode });
    p.$('.tmdb-review-toggle').dispatchEvent(event);
    return [event.defaultPrevented, top];
  });
  for (const [up, down] of [[[38, 'GamepadDPadUp'], [40, 'GamepadDPadDown']], [[38, 'GamepadLeftThumbStickUp'], [40, 'GamepadLeftThumbStickDown']], [[138, ''], [139, '']], [[203, ''], [204, '']], [[211, ''], [212, '']]]) {
    assert.deepEqual(steer(down, down, down, up, up, up), [[true, 300], [true, 500], [false, 500], [true, 200], [true, 0], [false, 0]], `the controller's ${down}`);
  }
  layout.toggle('layout-tv');
  assert.deepEqual(read('ArrowDown'), [[false, 0]], 'elsewhere the arrows scroll the page');
});
