import test from 'node:test';
import assert from 'node:assert/strict';
import { card, libraryOf, row, tagPage } from '../../helpers/tag-page.mjs';

// "Edit metadata" on a film's page or in a list: once it is saved, jellyfin-web reads the item again and draws it in
// place, with the page still open. The entry held of it is asked for then (pipeline/held-entries.ts itemReadAgain),
// not when its twenty seconds are over, so the way back finds the new tags.

const FILM = '<div id="itemDetailPage"><div class="detailImageContainer"></div></div>';
/** The film's page, a few seconds after the library showed the film. */
async function filmPage(t) {
  const page = await tagPage(t, '<div id="moviesPage"></div>', { library: libraryOf(['ac0', 'ac1', 'ac2']) });
  await page.add(row('a', 0, 3), page.document.getElementById('moviesPage'));
  await page.answerAll(); await page.rest();
  await page.navigate('#/details?id=ac1');
  page.document.getElementById('moviesPage').remove();
  await page.add(FILM);
  page.poster = page.document.querySelector('.detailImageContainer');
  page.clock.now += 5_000;
  await page.add(card('ac1'), page.poster);
  await page.rest();
  const before = page.requests.length;
  /** What was asked for from here on. */
  page.since = () => page.requests.slice(before).map(request => request.ids);
  /** As jellyfin-web does it: the old card goes and the new one comes in one step. */
  page.redraw = async () => { page.poster.replaceChildren(); await page.add(card('ac1'), page.poster); };
  return page;
}

test('a film edited on its own page is asked for at once, and its new tags are there before the way back', async t => {
  const page = await filmPage(t);
  assert.deepEqual(page.since(), [], 'opening the page asks nothing: the answer is five seconds old');
  page.library.ac1.Name = 'edited';
  await page.redraw();
  assert.deepEqual(page.since(), [['ac1']]);
  await page.look(); await page.answer(); await page.rest();
  assert.match(page.poster.textContent, /edited/);

  await page.navigate('#/movies');
  page.document.getElementById('itemDetailPage').remove();
  page.drawn.length = 0;
  await page.add(`<div id="moviesPage">${row('a', 0, 3)}</div>`);
  assert.match(page.document.querySelectorAll('.card')[1].textContent, /edited/, 'before the page is painted');
  assert.deepEqual(page.since(), [['ac1']], 'the way back asks nothing');
});

test('a film page jellyfin-web kept and shows again, its poster still on it: an edit made there is asked for at once too', async t => {
  const page = await filmPage(t), film = page.document.getElementById('itemDetailPage');
  await page.navigate('#/movies'); film.classList.add('hide'); await page.look();
  page.clock.now += 8_000;
  await page.navigate('#/details?id=ac1'); film.classList.remove('hide'); await page.rest();
  assert.deepEqual(page.since(), [], 'opening it again asks nothing');
  page.clock.now += 4_000;
  page.library.ac1.Name = 'edited';
  await page.redraw();
  assert.deepEqual(page.since(), [['ac1']]);
  await page.look(); await page.answer(); await page.rest();
  assert.match(page.poster.textContent, /edited/);
});

test('a kept page that is drawn anew as it opens is no sign of an edit', async t => {
  const page = await filmPage(t), film = page.document.getElementById('itemDetailPage');
  await page.navigate('#/movies'); film.classList.add('hide'); await page.look();
  page.clock.now += 8_000;
  await page.navigate('#/details?id=ac1'); film.classList.remove('hide'); await page.rest();
  page.clock.now += 1_000;
  await page.redraw(); await page.rest();
  assert.deepEqual(page.since(), []);
});

test('a page drawn over and over asks at most every two seconds', async t => {
  const page = await filmPage(t);
  for (let i = 0; i < 5; i++) { await page.redraw(); await page.look(); await page.answerAll(); await page.rest(); }
  assert.deepEqual(page.since(), [['ac1']]);
  page.clock.now += 2_000;
  await page.redraw(); await page.look(); await page.answerAll();
  assert.deepEqual(page.since(), [['ac1'], ['ac1']]);
});

test('a second card of an item, and the cards of another page, are drawn from what is held', async t => {
  const page = await filmPage(t);
  await page.add(row('a', 0, 3));
  await page.navigate('#/home');
  page.document.getElementById('itemDetailPage').remove();
  await page.add(`<div id="indexPage">${row('a', 0, 3)}</div>`);
  await page.look();
  assert.deepEqual(page.since(), []);
});
