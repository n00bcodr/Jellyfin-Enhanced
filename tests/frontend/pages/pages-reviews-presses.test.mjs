// Writing, changing and deleting a review shows before the server has answered and touches nothing else; a slow service
// holds back only its own reviews. Answers are held back by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../helpers/harness.mjs';
import { liveFixture } from '../helpers/live.mjs';
import { settle } from '../helpers/runtime/clock.mjs';

const theirs = { userId: 'other', userName: 'Other', content: 'Theirs', rating: 3 }, mine = { userId: 'user-a', userName: 'Me', content: 'Mine', rating: 4 };

/** A film's page. `hold(part, method)` keeps the requests whose address contains it waiting until the returned function answers. */
async function page(t, { reviews = [theirs], admin = false, critic = 'Fine film', anime = ['Anime'], lang, config = {} } = {}) {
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
      getItem: async () => ({ Id: 'item', Type: 'Movie', ProviderIds: { Tmdb: '7', ...(anime && { AniList: '5' }) } }),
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
    names: () => $$('.tmdb-review-card').map(card => card.querySelector('.tmdb-review-text')?.textContent.trim()),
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
