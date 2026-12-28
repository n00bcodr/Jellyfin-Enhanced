import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { deferred } from '../../helpers/harness.mjs';
import { card, grid, idOf, labelOf, labelsIn, libraryOf, row, tagPage } from '../../helpers/tag-page.mjs';

// From a card on the page to its tags: which cards are asked for, in how many requests, and when they are drawn.
// The screen is 1024 x 768; nothing moves (idle time, frames, timers, the clock) unless the test says so.

test('a library page asks for the cards on and near the screen in one request, and never walks the library', async t => {
  const html = grid('f', 100), all = labelsIn(html); // 500 films, seven rows of them within two screens
  const page = await tagPage(t, html, { library: libraryOf(all) });
  assert.equal(page.requests.length, 1);
  assert.deepEqual(page.requests[0].ids, all.slice(0, 35), 'the cards within one more screen, in page order');
  await page.answer();
  await page.rest();
  assert.equal(page.requests.length, 1, 'and nothing else, however long it waits');
  assert.equal(page.requests.some(r => !r.params.get('ids')), false, 'the whole list is never asked for');
  assert.deepEqual(page.tagged(), all.slice(0, 35));
  assert.equal(page.drawn.length, 35, 'each card drawn once; cards far from the screen cost nothing');
});

test('a browser before Chrome 88 has the tags too, those of cards that come later as well, and none on the link over a card', async t => {
  const page = await tagPage(t, row('a', 0, 4), { library: libraryOf(labelsIn(row('a', 0, 4)), 'later'), old: true });
  await page.answer();
  await page.rest();
  await page.add(card('later', [0, 220, 180, 200]));
  await page.answerAll();
  await page.rest();
  assert.deepEqual(page.tagged(), ['ac0', 'ac1', 'ac2', 'ac3', 'later']);
  assert.equal(page.document.querySelectorAll('.probe-tag').length, 5);
  assert.equal(page.document.querySelector('.cardOverlayContainer .probe-tag'), null);
});

test('a pageful of cards is asked for before any of them is measured, in one request with the cards further down', async t => {
  const html = grid('f', 20), measured = [];
  const page = await tagPage(t, '', { library: libraryOf(labelsIn(html)), answers: () => measured.push(page.boxReads) });
  await page.add(html);
  assert.deepEqual(page.requests.map(r => r.ids), [labelsIn(html)]);
  assert.deepEqual(measured, [0], 'the answer is on its way while the browser lays the page out');
  await page.answer();
  await page.rest();
  for (let y = 0; y < 20 * 220; y += 660) { await page.scrollTo(y); await page.runIdle(); }
  assert.equal(page.tagged().length, 100);
  assert.equal(page.requests.length, 1);
});

test('until the first posters of a page load are on the screen their tags are only asked for, and drawn right after', async t => {
  const shown = deferred(), html = row('a', 0, 4), all = labelsIn(html);
  let onScreen = false;
  const page = await tagPage(t, html, { library: libraryOf(all), loader: { ensure: async () => {}, firstView: () => (onScreen ? null : shown.promise) } });
  assert.deepEqual(page.requests.map(r => r.ids), [all], 'asked for at once');
  await page.answer();
  await page.runIdle();
  assert.deepEqual([page.drawn, page.boxReads], [[], 0], 'nothing is drawn or measured on posters that are not there yet');
  onScreen = true;
  shown.resolve();
  await page.runIdle();
  assert.deepEqual(page.tagged(), all, 'drawn from the answer that came meanwhile');
  assert.equal(page.requests.length, 1);
});

test('scrolling on asks for the next hundred cards in one request, and has them before they are on screen', async t => {
  const html = grid('f', 100), all = labelsIn(html);
  const page = await tagPage(t, html, { library: libraryOf(all) });
  await page.answer();
  await page.rest();
  for (let y = 220; y <= 20 * 220; y += 220) {
    await page.scrollTo(y);
    const onScreen = all.slice((y / 220) * 5, (y / 220) * 5 + 15);
    assert.deepEqual(onScreen.filter(label => !page.tagsOf(label)), [], `no bare poster at ${y}`);
    await page.answerAll();
    await page.runIdle();
  }
  assert.equal(page.requests.length, 2, 'twenty rows of scrolling, one more request');
  assert.equal(page.requests[1].ids.length, 100);
});

test('a card whose item is held gets its tags in the step it is added: no request answered, no frame, no idle time', async t => {
  const page = await tagPage(t, row('a', 0, 4), { library: libraryOf('ac0', 'ac1', 'ac2', 'ac3') });
  await page.answer();
  page.idle.length = page.frames.length = 0;
  await page.add(row('a', 300, 4));
  assert.equal(page.document.querySelectorAll('.probe-tag').length, 8);
  assert.equal(page.requests.length, 1);
});

test('sections that arrive one by one share requests: two at a time, the rest together', async t => {
  const page = await tagPage(t, '', { library: libraryOf(['a', 'b', 'c', 'd', 'e'].flatMap(name => labelsIn(row(name, 0, 4)))) });
  for (const [i, name] of ['a', 'b', 'c', 'd', 'e'].entries()) await page.add(row(name, i * 100, 4));
  assert.deepEqual(page.requests.map(r => r.ids.length), [4, 4]);
  await page.answer();
  assert.deepEqual(page.requests.map(r => r.ids.length), [4, 4, 12], 'what gathered meanwhile goes in one request');
  await page.answerAll();
  assert.equal(page.tagged().length, 20);
});

test('an item in two rows is asked for once and drawn in both', async t => {
  const page = await tagPage(t, card('x') + card('x', [200, 0, 180, 200]), { library: libraryOf('x') });
  await page.add(card('x', [400, 0, 180, 200]));
  assert.deepEqual(page.requests.map(r => r.ids), [['x']]);
  await page.answer();
  assert.deepEqual(page.tagged(), ['x', 'x', 'x']);
});

test('the link jellyfin-web lays over a card is not another card: each is measured once and drawn once, also when hovered', async t => {
  const page = await tagPage(t, '', { library: libraryOf(labelsIn(grid('f', 3))) });
  await page.add(grid('f', 3));
  assert.equal(page.boxReads, 15);
  await page.answer();
  assert.equal(page.drawn.length, 15);
  // Elsewhere than in the React libraries the link comes with the pointer.
  const [overlay] = page.document.querySelectorAll('.cardOverlayContainer');
  const link = overlay.firstElementChild;
  link.remove();
  overlay.append(link);
  await page.look();
  assert.deepEqual([page.boxReads, page.drawn.length, page.requests.length], [15, 15, 1]);
});

test('the cards on screen are drawn when the answer comes, the ones near it in idle time', async t => {
  const page = await tagPage(t, grid('f', 6), { library: libraryOf(labelsIn(grid('f', 6))) });
  page.idle.length = 0;
  await page.answer();
  assert.deepEqual(page.tagged(), labelsIn(grid('f', 5)), 'the four rows that reach into the screen and the one just below it, which the page may still move up');
  await page.runIdle();
  assert.equal(page.tagged().length, 30);
});

test('the frame that shows the posters is not held up by tags nobody sees: the row just below the screen has its own right after it, before idle time', async t => {
  const films = labelsIn(grid('f', 6)), page = await tagPage(t, `<div class="view">${grid('f', 6)}</div>`, { library: libraryOf(films) });
  await page.answer(); await page.rest();
  assert.equal(page.tagged().length, 30);
  // The page again, as jellyfin-web builds it on the way back: every entry is held.
  page.document.querySelector('.view').remove();
  await page.navigate('#/movies');
  page.frames.length = page.idle.length = 0;
  await page.add(`<div class="view">${grid('f', 6)}</div>`);
  assert.deepEqual(page.tagged(), labelsIn(grid('f', 4)), 'before the first paint: the four rows that reach into the screen');
  await page.paint();
  assert.deepEqual(page.tagged(), labelsIn(grid('f', 5)), 'right after it: the row just below, which the page may still move up');
  await page.runIdle();
  assert.equal(page.tagged().length, 30);
  assert.equal(page.requests.length, 1);
});

test('a screenful is drawn in one go however slow the device; more than that in slices, a frame each', async t => {
  const html = Array.from({ length: 60 }, (_, i) => card(`m${i}`, [(i % 10) * 100, Math.floor(i / 10) * 120, 90, 110])).join('');
  const page = await tagPage(t, html, { library: libraryOf(labelsIn(html)) });
  const render = page.pipeline.getRenderer('probe');
  const draw = render.renderFromServerCache;
  let cost = 5;
  render.renderFromServerCache = (...args) => { page.clock.now += cost; draw(...args); };
  page.frames.length = 0;
  await page.answer();
  assert.equal(page.tagged().length, 40, '200 ms worth');
  cost = 50;
  page.frames.splice(0).forEach(frame => frame());
  assert.equal(page.tagged().length, 52, 'a phone\'s screenful, at 50 ms a card');
  await page.runFrames();
  assert.equal(page.tagged().length, 60);
});

test('a page that builds up in steps: the boxes of its posters are read once, when it is laid out for the frame that shows them', async t => {
  const rows = ['a', 'b', 'c', 'd'].map((name, i) => row(name, i * 220, 5)), all = labelsIn(rows.join(''));
  const page = await tagPage(t, '', { library: libraryOf([...all, 'gone']), layouts: true });
  for (const html of rows) await page.add(html);
  await page.add(card('gone')); page.document.body.lastElementChild.remove();
  assert.deepEqual([page.boxReads, page.requests.length > 0], [0, true], 'asked for at once, with no layout for each step');
  await page.answerAll();
  assert.deepEqual(page.drawn, []);
  await page.layout();
  assert.equal(page.boxReads, 20, 'each poster once, and none that is gone');
  assert.deepEqual(page.tagged().slice(0, 15), all.slice(0, 15), 'in the frame that shows them, before it is painted');
});

test('drawn between the layout and the paint: a slow device\'s whole screen at once, and right after that picture the fit and the row just below', async t => {
  const html = grid('f', 6), page = await tagPage(t, '', { library: libraryOf(labelsIn(html)), layouts: true }), fits = [];
  page.JE.core.tagLayout.flushFit = () => fits.push(page.tagged().length);
  const render = page.pipeline.getRenderer('probe'), draw = render.renderFromServerCache;
  render.renderFromServerCache = (...args) => { page.clock.now += 20; draw(...args); };
  await page.add(html); await page.answerAll(); await page.layout();
  assert.deepEqual([page.tagged(), fits], [labelsIn(grid('f', 4)), []], 'the four rows that reach into the screen, at 20 ms a card');
  await page.runTimers(0);
  assert.deepEqual([page.tagged(), fits], [labelsIn(grid('f', 5)), [20]], 'with no other frame in between; the fit comes first');
});

test('hundreds of cards in one frame, the row at the top added last: the first ones of the page are read', async t => {
  const page = await tagPage(t, '<main></main>', { library: libraryOf('topc0', 'topc1'), layouts: true });
  await page.add(grid('f', 50), page.document.querySelector('main'));
  page.document.querySelector('main').insertAdjacentHTML('beforebegin', row('top', 0, 2)); await page.add('');
  await page.answerAll(); await page.layout(); await page.answerAll();
  assert.deepEqual(page.tagged().slice(0, 2), ['topc0', 'topc1']);
});

test('cards that come near are sorted without asking the window for its size, which has a phone lay the page out', async t => {
  const html = grid('f', 20), all = labelsIn(html);
  const page = await tagPage(t, html, { library: libraryOf(all) });
  await page.answerAll();
  await page.look();
  const before = page.sizeReads;
  await page.scrollTo(6 * 768);
  assert.ok(page.tagged().length > 35, 'cards came near');
  assert.equal(page.sizeReads - before, 0);
});

test('a page of thousands of cards reads few boxes and draws only what is near the screen', async t => {
  const html = grid('f', 1000), all = labelsIn(html);
  const page = await tagPage(t, html, { library: libraryOf(all) });
  assert.ok(page.boxReads <= 200, `${page.boxReads} boxes read`);
  await page.answerAll();
  await page.rest();
  assert.equal(page.tagged().length, 35);
});

test('cards hidden by Hidden Content are not asked for or drawn until they are shown again', async t => {
  const page = await tagPage(t, card('seen') + card('gone', undefined, { cls: 'je-hidden' }), { library: libraryOf('seen', 'gone') });
  await page.answer();
  await page.rest();
  assert.deepEqual(page.requests.map(r => r.ids), [['seen']]);
  page.document.querySelector('.je-hidden').classList.remove('je-hidden');
  await page.look();
  await page.answer();
  await page.runIdle();
  assert.equal(page.tagsOf('gone'), 'gone tags');
});

test('a page filled while it is hidden gets the tags of its first screen in one go when it is shown, not in idle time', async t => {
  const page = await tagPage(t, '', { library: libraryOf(labelsIn(grid('f', 6))) });
  await page.add(`<div class="hide">${grid('f', 6)}</div>`);
  await page.answer();
  assert.deepEqual(page.tagged(), []);
  page.document.querySelector('.hide').classList.remove('hide');
  await page.look();
  assert.deepEqual(page.tagged(), labelsIn(grid('f', 5)), 'the four rows that reach into the screen and the one just below it, which the page may still move up');
  assert.equal(page.requests.length, 1);
});

test('moving to another page and back asks for nothing that was just answered; later only for what is near the screen', async t => {
  const view = html => `<div class="view">${html}</div>`;
  const page = await tagPage(t, view(grid('f', 40)), { library: libraryOf(labelsIn(grid('f', 40)), 'x') });
  await page.answer();
  await page.rest();
  const films = page.document.querySelector('.view');
  await page.navigate('#/details?id=x');
  films.classList.add('hide'); // jellyfin-web keeps the view
  await page.look();
  await page.add(view(card('x')));
  await page.answer();
  await page.navigate('#/movies');
  films.classList.remove('hide');
  await page.rest();
  assert.equal(page.requests.length, 2, 'the first page, the second page, and no walk for either move');
  assert.equal(page.tagged().length, 36);

  films.classList.add('hide');
  await page.look();
  page.clock.now += 21_000;
  films.classList.remove('hide');
  await page.look();
  assert.deepEqual(new Set(page.requests.at(-1).ids), new Set(labelsIn(grid('f', 7))), 'the kept view asks again for the cards near the screen');
});

test('an edit made within the twenty seconds shows on the page gone back to, once they are over, without scrolling', async t => {
  for (const kept of [true, false]) { // a view jellyfin-web keeps, and one it builds again
    const page = await tagPage(t, `<div id="home">${row('a', 0, 3)}</div>`, { library: libraryOf('ac0', 'ac1', 'ac2') });
    await page.answer(); await page.rest();
    const home = page.document.getElementById('home');
    page.clock.now += 5_000; await page.navigate('#/details?id=ac0');
    if (kept) home.classList.add('hide'); else home.remove();
    await page.look();
    page.library.ac0 = { Name: 'edited' };
    page.clock.now += 5_000; await page.navigate('#/home');
    if (kept) home.classList.remove('hide'); else await page.add(row('a', 0, 3));
    await page.rest();
    assert.equal(page.requests.length, 1, 'asked ten seconds ago');
    assert.equal(page.tagsOf('ac0'), 'ac0 tags');
    page.clock.now += 10_000; await page.runTimers(10_000); await page.rest();
    assert.deepEqual(page.requests.slice(1).map(r => r.ids), [['ac0', 'ac1', 'ac2']], 'one request for the page');
    await page.answer(); await page.rest();
    assert.equal(page.tagsOf('ac0'), 'edited');
    page.clock.now += 60_000; await page.runTimers(60_000); await page.rest();
    assert.equal(page.requests.length, 2, 'and no more while nothing moves');
  }
});
test('a page that is only looked at or scrolled does not ask again by itself', async t => {
  const html = grid('f', 100), page = await tagPage(t, html, { library: libraryOf(labelsIn(html)) });
  await page.answer(); await page.rest();
  for (const y of [660, 0, 660, 0]) { page.clock.now += 2_000; await page.scrollTo(y); await page.rest(); }
  await page.answerAll();
  const asked = page.requests.length;
  page.clock.now += 60_000; await page.runTimers(60_000); await page.rest();
  assert.equal(page.requests.length, asked);
});

test('a confirming answer touches nothing on the page; a changed entry redraws its card only, in one step', async t => {
  const page = await tagPage(t, row('a', 0, 4), { library: libraryOf('ac0', 'ac1', 'ac2', 'ac3') });
  await page.answer();
  await page.rest();
  page.clock.now += 21_000;
  const changes = [], bare = [];
  new page.window.MutationObserver(list => { changes.push(...list); if (!page.tagsOf('ac1')) bare.push('ac1'); }).observe(page.document.body, { childList: true, subtree: true, attributes: true });
  await page.add('<div class="view"></div>');
  changes.length = 0;
  page.document.body.append(page.document.querySelector('.card')); // comes near the screen again
  await page.add('');
  await page.look();
  await page.answer();
  assert.equal(page.requests.length, 2);
  assert.deepEqual(page.requests[1].ids, ['ac0']);
  assert.equal(changes.filter(change => change.target.closest('.card')).length, 0, 'confirmed: no node added, removed or changed');
  assert.equal(page.drawn.length, 4);

  page.library.ac1 = { Name: 'new tags', LastUpdated: 2 };
  page.library.ac2 = { ...page.library.ac2, LastUpdated: 2 }; // stored again, nothing to see
  page.pipeline.waitForServerCache(() => true, { delays: [0] });
  await page.runTimers(0);
  await page.answerAll();
  assert.equal(page.tagsOf('ac1'), 'new tags');
  assert.deepEqual(page.drawn.slice(4), ['ac1']);
  assert.deepEqual(bare, [], 'the card never stood without tags in between');
  assert.deepEqual(page.refreshed, [['ac1']], 'and the facts renderers derived from it are dropped');
});

/** Home with the cards "a" and "b", kept out of sight while the page of "a" is open, whose entry is answered anew. */
async function besideItsOwnPage(t, { meanwhile = async () => {}, wait = 6000 } = {}) {
  const page = await tagPage(t, `<div id="home">${card('a')}${card('b', [200, 0, 180, 200])}</div>`, { library: libraryOf('a', 'b'), server: { confirm: ['a', 'b'] } });
  await page.answer(); await page.rest();
  const home = page.document.getElementById('home'), cleared = [], clear = page.JE.core.tagLayout.clearCard;
  page.JE.core.tagLayout.clearCard = owner => { cleared.push(labelOf(owner.closest('.card').dataset.id)); clear(owner); };
  home.className = 'hide';
  await page.navigate('#/details');
  await page.look();
  await meanwhile(page);
  page.clock.now += 6000;
  await page.add(`<div id="details">${card('a')}</div>`);
  const [request] = page.asks();
  page.clock.now += wait;
  return Object.assign(page, { home, cleared, request, atHome: label => home.querySelector(`[data-id="${idOf(label)}"] .probe-tag`)?.textContent ?? null,
    async back() { page.document.getElementById('details').remove(); home.className = ''; await page.navigate('#/home'); } });
}

test('a poster on a page kept out of sight loses its tags as soon as the server says something else of the title, and has the new ones when it is shown', async t => {
  const page = await besideItsOwnPage(t, { wait: 100 });
  page.library.a = { Name: 'a without genre' };
  await page.answer(page.request);
  await page.back();
  assert.deepEqual([page.atHome('a'), page.atHome('b')], [null, 'b tags'], 'what the page shows first');
  await page.rest();
  assert.equal(page.atHome('a'), 'a without genre');
});

test('a poster on a page kept out of sight is not touched when the server says the same of the title', async t => {
  const page = await besideItsOwnPage(t, { wait: 100 });
  await page.answer(page.request);
  assert.deepEqual([page.atHome('a'), page.cleared], ['a tags', []]);
});

test('a poster on a page kept out of sight keeps its tags when the server could not be asked about the title', async t => {
  const page = await besideItsOwnPage(t, { wait: 100 });
  await page.fail(503, page.request); await page.rest();
  assert.deepEqual([page.atHome('a'), page.cleared], ['a tags', []]);
});

test('titles that Spoiler Guard can hide while the server is gone for a moment: the tags on the page stay, a new card gets none of before, and after a pause each has what the server says', async t => {
  const page = await tagPage(t, card('a') + card('b', [200, 0, 180, 200]), { library: libraryOf('a', 'b'), server: { confirm: ['a', 'b'] } });
  await page.answer(); await page.rest();
  await page.scrollTo(5000); page.clock.now += 6000; await page.scrollTo(0);
  await page.add(`<div id="new">${card('a', [400, 0, 180, 200])}</div>`);
  await page.fail(503); await page.rest(); await page.runTimers(50);
  assert.deepEqual(page.fallbacks().map(({ ids }) => ids), [['a']], 'for the new card');
  await page.fail(503, page.fallbacks()[0]); await page.rest();
  const added = () => page.document.querySelector('#new .probe-tag')?.textContent ?? null;
  assert.deepEqual([page.tagsOf('a'), page.tagsOf('b'), added()], ['a tags', 'b tags', null]);
  page.library.a = { Name: 'a without genre' };
  page.clock.now += 30_000;
  await page.runTimers(30_000); await page.rest(); await page.answerAll(); await page.rest();
  assert.deepEqual([page.tagsOf('a'), page.tagsOf('b'), added()], ['a without genre', 'b tags', 'a without genre']);
});

for (const [what, confirm, due] of [['a title that Spoiler Guard can hide', ['a', 'z'], 35], ['any other title', [], 30]]) test(`${what}: its question fails when the next one is planned already, and it is asked for again all the same, for as long as the server is gone`, async t => {
  const page = await tagPage(t, card('a') + card('z', [0, 5000, 180, 200]), { library: libraryOf('a', 'z'), server: { confirm } });
  await page.answer(); await page.rest();
  await page.scrollTo(5000); await page.answerAll();
  await page.pass(21_000); await page.scrollTo(0); await page.answerAll(); await page.pass(21_000);
  const gone = page.clock.now, asked = () => page.requests.filter(({ at }) => at > gone).map(({ ids, at }) => `${ids} ${(at - gone) / 1000}`);
  await page.scrollTo(5000); await page.fail(503);
  await page.pass(15_000); await page.scrollTo(0); await page.fail(503);
  page.library.a = { Name: 'a hidden' };
  await page.pass(60_000);
  assert.deepEqual(asked(), ['a 15', `a ${due}`], 'as soon as it is due');
  await page.fail(503); await page.pass(60_000);
  assert.deepEqual([asked().slice(2), page.tagsOf('a')], [['a 135'], 'a tags']);
  await page.answer(); await page.rest();
  assert.equal(page.tagsOf('a'), 'a hidden');
  await page.pass(3_600_000);
  assert.equal(asked().length, 3, 'no poster waits any more');
});

for (const TagCacheServerMode of [true, false]) test(`the server is gone, its index is ${TagCacheServerMode ? 'on' : 'off'}: nothing is asked while the browser tab is out of sight, and one question when it is shown again`, async t => {
  let gone = true, hidden = false;
  const page = await tagPage(t, card('a'), { library: libraryOf('a'), config: { TagCacheServerMode }, answers: request => {
    request.answered = true;
    if (gone) request.reject({ status: 503 });
    else request.resolve(TagCacheServerMode ? page.entriesFor(request) : { StripRevision: 'none', Items: [{ Id: idOf('a'), Type: 'Movie', Name: 'a tags' }] });
  } });
  Object.defineProperty(page.document, 'hidden', { get: () => hidden });
  Object.defineProperty(page.document, 'visibilityState', { get: () => (hidden ? 'hidden' : 'visible') });
  const tab = async out => { hidden = out; page.document.dispatchEvent(new page.window.Event('visibilitychange')); await page.pass(0); };
  await page.pass(1000);
  const asked = () => page.requests.splice(0).length;
  assert.notEqual(asked(), 0);
  await tab(true); await tab(false);
  assert.equal(asked(), 0, 'not each time');
  await tab(true); await page.pass(3_600_000);
  assert.equal(asked(), 0, 'out of sight');
  gone = false;
  await tab(false); await page.pass(1000); await page.rest();
  assert.deepEqual([asked(), page.tagsOf('a')], [1, 'a tags']);
  await tab(true); await tab(false); await page.pass(3_600_000);
  assert.equal(asked(), 0, 'nothing waits any more');
});

test('a card that is taken off the page while its item waits for an answer is not asked for any more', async t => {
  const page = await tagPage(t, card('a'), { library: libraryOf('a'), server: { confirm: ['a'] } });
  await page.answer(); await page.rest();
  await page.scrollTo(5000); await page.pass(6000); await page.scrollTo(0); await page.fail(503);
  page.document.querySelector('.card').remove();
  await page.pass(3_600_000);
  assert.deepEqual(page.asks(), []);
});

test('a poster on a page kept out of sight that waits to be drawn again for a setting loses its old tags as well', async t => {
  const page = await besideItsOwnPage(t, { wait: 100, meanwhile: async page => {
    page.clock.now += 6000;
    page.pipeline.redraw(['probe']);
    await settle();
  } });
  assert.equal(page.atHome('a'), 'a tags');
  page.library.a = { Name: 'a without genre' };
  await page.answer(page.request);
  await page.back();
  assert.deepEqual([page.atHome('a'), page.atHome('b')], [null, 'b tags']);
});

test('a slow answer that is asked for once more takes the tags away that it says are over, on every page', async t => {
  const page = await besideItsOwnPage(t);
  page.library.a = { Name: 'a without genre' };
  await page.answer(page.request);
  await page.back();
  await page.look();
  assert.equal(page.atHome('a'), null, 'not until the next answer');
});

test('a slow answer that is asked for once more takes the tags of a poster on screen away as well', async t => {
  const page = await tagPage(t, card('a') + card('b', [200, 0, 180, 200]), { library: libraryOf('a', 'b'), server: { confirm: ['a', 'b'] } });
  await page.answer(); await page.rest();
  await page.scrollTo(5000); page.clock.now += 6000; await page.scrollTo(0);
  page.library.a = { Name: 'a without genre' };
  page.clock.now += 6000;
  await page.answer();
  assert.deepEqual([page.tagsOf('a'), page.tagsOf('b')], [null, 'b tags']);
});

/** Answer the one request that is out, `ms` after it was sent. */
async function answerAfter(page, ms) {
  assert.equal(page.asks().length, 1);
  page.clock.now += ms;
  await page.answer();
  await page.rest();
}

test('a server that needs six seconds for an answer: titles that Spoiler Guard can hide have their tags too, after one more question', async t => {
  const page = await tagPage(t, card('guarded') + card('plain', [200, 0, 180, 200]), { library: libraryOf('guarded', 'plain', 'next'), server: { confirm: ['guarded', 'next'] } });
  await page.rest();
  await answerAfter(page, 6000);
  assert.deepEqual([page.tagsOf('plain'), page.tagsOf('guarded')], ['plain tags', null], 'it may have been hidden within those seconds');
  assert.deepEqual(page.asks().map(({ ids }) => ids), [['guarded']], 'asked for again without anybody scrolling');
  await answerAfter(page, 6000);
  assert.deepEqual([page.tagsOf('guarded'), page.requests.length], ['guarded tags', 2]);
  // It is known by now how slow the server is.
  await page.add(card('next', [400, 0, 180, 200])); await page.rest();
  await answerAfter(page, 6000);
  assert.deepEqual([page.tagsOf('next'), page.requests.length], ['next tags', 3]);
});

test('one slow answer among quick ones is asked for once more each time, and a title that waited through several has its tags after the second', async t => {
  const page = await tagPage(t, card('a'), { library: libraryOf('a', 'b', 'c'), server: { confirm: ['a', 'b', 'c'] } });
  await page.rest();
  await answerAfter(page, 6000);
  const [again] = page.asks();
  await page.add(card('b', [200, 0, 180, 200])); await page.rest();
  await page.answer(page.asks()[1]); await page.rest();
  assert.equal(page.tagsOf('b'), 'b tags');
  page.clock.now += 6000;
  await page.answer(again); await page.rest();
  assert.equal(page.tagsOf('a'), 'a tags');
  await page.add(card('c', [400, 0, 180, 200])); await page.rest();
  await answerAfter(page, 100);
  assert.deepEqual([page.tagsOf('c'), page.asks().length], ['c tags', 0]);
  await page.scrollTo(5000); page.clock.now += 6000; await page.scrollTo(0);
  page.library.c = { Name: 'c hidden' };
  await answerAfter(page, 6000);
  assert.equal(page.asks().length, 1, 'the slow one stands for nothing once the server was quick again');
});

test('an item the index does not have goes to tag-data; the index\'s cards do not', async t => {
  const page = await tagPage(t, card('known') + card('new', [200, 0, 180, 200]), { library: libraryOf('known') });
  await page.answer();
  await page.runTimers(50);
  assert.deepEqual(page.fallbacks().map(r => r.ids), [['new']]);
  page.fallbacks()[0].resolve({ Items: [{ Id: idOf('new'), Type: 'Movie', Name: 'from tag-data' }], StripRevision: 'none' });
  await page.rest();
  assert.equal(page.tagsOf('new'), 'from tag-data');
  // Indexed since: the next look finds it and corrects the card.
  page.library.new = { Name: 'from the index' };
  page.clock.now += 21_000;
  page.pipeline.waitForServerCache(() => true, { delays: [0] });
  await page.runTimers(0);
  await page.answerAll();
  assert.equal(page.tagsOf('new'), 'from the index');
});

test('an item that left the index is not looked up once more after 3,000 other titles, as long as the server still has no entry for it', async t => {
  const others = Array.from({ length: 3000 }, (_, i) => `f${i}`), page = await tagPage(t, card('gone'), { library: libraryOf('gone', others) });
  const look = async () => { page.clock.now += 21_000; await page.scrollTo(5000); await page.scrollTo(0); await page.answerAll(); await page.rest(); await page.runTimers(50); };
  await page.answer();
  delete page.library.gone;
  await look();
  const [lookup] = page.fallbacks();
  lookup.answered = true;
  lookup.resolve({ Items: [{ Id: idOf('gone'), Type: 'Movie', Name: 'from tag-data' }], StripRevision: 'none' });
  await page.rest();
  assert.equal(page.tagsOf('gone'), 'from tag-data');
  await page.add(others.map(label => card(label)).join(''));
  await page.rest(); await page.answerAll(); await page.rest();
  await look();
  assert.equal(page.requests.filter(({ ids }) => ids.includes('gone') && ids.length > 1).length, 1, 'the server was asked for its entry again');
  assert.deepEqual([page.tagsOf('gone'), page.fallbacks().length], ['from tag-data', 0]);
});

test('a failed request is not taken for "no tags": new cards ask tag-data, drawn ones keep theirs and ask again', async t => {
  const page = await tagPage(t, card('old'), { library: libraryOf('old', 'new') });
  await page.answer();
  page.clock.now += 21_000;
  await page.add(card('new', [200, 0, 180, 200]) + card('old', [400, 0, 180, 200]));
  assert.deepEqual(page.asks().map(r => r.ids), [['new', 'old']]);
  await page.fail(503);
  assert.deepEqual(page.tagged(), ['old', 'old']);
  await page.runTimers(50);
  assert.deepEqual(page.fallbacks().map(r => r.ids), [['new']]);
  await page.add(card('old', [600, 0, 180, 200]));
  assert.deepEqual(page.asks().map(r => r.ids), [['old']], 'what could not be confirmed is asked for at the next look');
});

test('with the server\'s index off (404) cards use tag-data for the rest of the session, and nothing stays in the browser', async t => {
  const page = await tagPage(t, card('a'), { kept: JSON.stringify({ scope: 'server-a:user-a', schema: 55, strip: 'none', stamp: 0, savedAt: Date.now(), entries: [] }) });
  await page.fail(404);
  await page.add(card('b', [200, 0, 180, 200]));
  await page.runTimers(50);
  assert.equal(page.requests.filter(r => r.path.startsWith('tag-cache/')).length, 1);
  assert.deepEqual(page.fallbacks().map(r => r.ids), [['a', 'b']]);
  assert.equal(page.kept(), null);
});

test('review averages travel once: later requests name the ones already here', async t => {
  const page = await tagPage(t, card('a'), { library: libraryOf('a', 'b'), server: { reviewRevision: 'r1', reviewRatings: { 'movie:42': { average: 4.5, count: 2 } } } });
  assert.equal(page.requests[0].params.get('knownReviews'), null);
  const waited = page.pipeline.getReviewRatings();
  await page.answer();
  assert.equal((await waited).get('movie:42'), 4.5);
  delete page.server.reviewRatings;
  await page.add(card('b', [200, 0, 180, 200]));
  assert.equal(page.requests[1].params.get('knownReviews'), 'r1');
  await page.answer();
  assert.equal(page.pipeline.peekReviewRatings().get('movie:42'), 4.5, 'an answer without them says they stand');
  assert.equal(page.pipeline.getReviewRatingsRequestedAt(), page.clock.now);
});

test('an answer from before a review changed does not take away the averages that came with it', async t => {
  const averages = average => ({ 'movie:42': { average, count: 2 } });
  const page = await tagPage(t, card('a'), { library: libraryOf('a', 'b', 'c'), server: { reviewRevision: 'r1', reviewRatings: averages(4) } });
  await page.answer();
  await page.add(card('b', [200, 0, 180, 200])); page.clock.now += 5;
  await page.add(card('c', [400, 0, 180, 200]));
  const [first, second] = page.asks();
  page.server.reviewRevision = 'r2'; page.server.reviewRatings = averages(2);
  await page.answer(first);
  page.server.reviewRevision = 'r1'; delete page.server.reviewRatings; // "the ones you have", said of the ones it had
  await page.answer(second);
  assert.equal(page.pipeline.peekReviewRatings().get('movie:42'), 2);
});

test('one observer watches every card, a screen ahead, and lets the browser look twenty times a second instead of in every frame', async t => {
  const html = grid('f', 20);
  const page = await tagPage(t, html, { library: libraryOf(labelsIn(html)) });
  assert.equal(page.near.targets.size, 100);
  assert.deepEqual({ ...page.near.options }, { rootMargin: '100%', scrollMargin: '0px 100%', delay: 50 });
});

test('without an IntersectionObserver every card is asked for and drawn', async t => {
  const html = grid('f', 50);
  const page = await tagPage(t, html, { library: libraryOf(labelsIn(html)), observer: false });
  await page.answerAll();
  await page.runFrames();
  await page.runIdle();
  assert.deepEqual(page.requests.map(r => r.ids.length), [100, 100, 50]);
  assert.equal(page.tagged().length, 250);
});

test('waiting for data the server still looks up asks again for what is near the screen, and draws it when it comes', async t => {
  const page = await tagPage(t, card('m'), { library: libraryOf('m') });
  await page.answer();
  const waited = page.pipeline.waitForServerCache(entries => [...entries].some(entry => entry.Logos), { delays: [2000, 3000, 5000] });
  await page.runTimers(2000);
  assert.deepEqual(page.asks().map(r => r.ids), [['m']]);
  await page.answer();
  page.library.m = { Name: 'with a logo', Logos: [{ kind: 'provider', name: 'Oracle' }] };
  await page.runTimers(3000);
  await page.answer();
  assert.equal(await waited, true);
  assert.equal(page.tagsOf('m'), 'with a logo');
  assert.equal(page.requests.length, 3);
});

test('that wait ends at its bound, when stopped, with the user, and at once with the server\'s index switched off', async t => {
  const page = await tagPage(t, card('m'), { library: libraryOf('m') });
  await page.answer();
  const bounded = page.pipeline.waitForServerCache(() => false, { delays: [100] });
  await page.runTimers(100);
  await page.answer();
  assert.equal(await bounded, false);
  const stopped = page.pipeline.waitForServerCache(() => true, { delays: [100] });
  page.pipeline.stopWaitingForServerCache();
  await page.runTimers(100);
  assert.equal(await stopped, false);
  const others = page.pipeline.waitForServerCache(() => true, { delays: [100] });
  await page.switchUser('user-b');
  await page.answerAll();
  const before = page.requests.length;
  await page.runTimers(100);
  assert.equal(await others, false);
  page.JE.pluginConfig.TagCacheServerMode = false;
  assert.equal(await page.pipeline.waitForServerCache(() => true, { delays: [100] }), false);
  assert.equal(page.requests.length, before, 'none of them asked anything more');
});

test('the data of the tags is read so that a page being opened can break it off, and is asked for per item when that read fails', async t => {
  const html = row('a', 0, 2), all = labelsIn(html);
  for (const fails of [false, true]) {
    const page = await tagPage(t, '', { library: libraryOf(all) }), asides = [];
    page.JE.core.api = { aside: url => { const read = deferred(); asides.push({ url, ...read }); return read.promise; } };
    page.window.console.warn = () => {};
    await page.add(html);
    assert.deepEqual([page.asks().length, asides.length], [0, 1], 'not through the client of jellyfin-web, which cannot break one off');
    assert.equal(new URL(asides[0].url, 'http://x').searchParams.get('ids').split(',').length, 2);
    if (fails) asides[0].reject({ status: 500 }); else asides[0].resolve(page.entriesFor({ ids: all }));
    await page.rest(); await page.runTimers(1000);
    assert.deepEqual([page.tagged().length, page.fallbacks().length > 0], fails ? [0, true] : [2, false]);
  }
});

test('the poster of a details page kept out of sight, which jellyfin-web takes the artwork off, loses its tags as soon as the server says something else of the title', async t => {
  const art = `background-image: url("http://jellyfin.test/Items/${idOf('film')}/Images/Primary")`;
  const page = await tagPage(t, `<div class="page"><div class="card" data-type="Movie"><div class="cardScalable"><div class="cardImageContainer" style='${art}' data-rect="0,0,180,200"></div></div></div></div>`,
    { library: libraryOf('film'), server: { confirm: ['film'] } });
  const view = page.document.querySelector('.page'), image = view.querySelector('.cardImageContainer'), says = () => view.querySelector('.probe-tag')?.textContent ?? null;
  await page.rest(); await page.answerAll(); await page.rest();
  assert.equal(says(), 'film tags');
  view.classList.add('hide'); image.style.backgroundImage = '';
  await page.navigate('#/details?id=similar'); await page.rest();
  page.clock.now += 6000;
  page.library.film = { Name: 'film without genre' };
  await page.add(`<div id="similar">${card('film')}</div>`); await page.rest(); await page.answerAll();
  page.document.getElementById('similar').remove();
  view.classList.remove('hide');
  await page.navigate('#/details?id=film');
  assert.equal(says(), null, 'what the page shows first');
  image.setAttribute('style', art);
  await settle(); await page.rest(); await page.answerAll(); await page.rest();
  assert.equal(says(), 'film without genre');
});

test('a details poster out of sight, which jellyfin-web takes the artwork off, has what changed meanwhile when it is back', async t => {
  const art = `background-image: url("http://jellyfin.test/Items/${idOf('film')}/Images/Primary")`;
  const page = await tagPage(t, `<div class="page"><div class="card" data-type="Movie"><div class="cardScalable"><div class="cardImageContainer" style='${art}' data-rect="0,0,180,200"></div><div class="cardOverlayContainer"></div></div></div></div>`,
    { library: { film: { Name: 'Film' } } });
  const view = page.document.querySelector('.page'), image = view.querySelector('.cardImageContainer'), said = () => page.document.querySelector('.said')?.textContent;
  let word = 'Critic';
  page.pipeline.registerRenderer('said', { isEnabled: () => true, undraw: host => host.querySelector('.said')?.remove(), renderFromServerCache(host) {
    host.insertAdjacentHTML('beforeend', `<span class="said">${word}</span>`);
  } });
  await page.rest(); await page.answerAll(); await page.rest();
  assert.equal(said(), 'Critic');
  // Another page is opened over it.
  view.classList.add('hide'); image.style.backgroundImage = '';
  await page.rest();
  word = 'Kritiker';
  page.pipeline.redraw(['said']);
  await settle(); await page.rest();
  assert.equal(said(), 'Critic', 'it keeps its tags until then');
  for (const first of ['shown', 'artwork']) {
    if (first === 'shown') view.classList.remove('hide'); else image.setAttribute('style', art);
    await settle(); await page.rest();
  }
  await page.answerAll(); await page.rest();
  assert.equal(said(), 'Kritiker');
  assert.equal(page.document.querySelectorAll('.said').length, 1);
  assert.equal(page.fallbacks().length, 0);
});

test('a search that replaces its results again and again lets go of the cards it had', async t => {
  const page = await tagPage(t, '<div id="results"></div>', { library: {} });
  const maps = new Set(), set = page.window.Map.prototype.set;
  page.window.Map.prototype.set = function (key, value) { maps.add(this); return set.call(this, key, value); };
  t.after(() => { page.window.Map.prototype.set = set; });
  const results = page.document.querySelector('#results');
  const held = new Set();
  for (let search = 0; search < 100; search++) {
    results.replaceChildren();
    page.window.location.hash = `#/search?query=${search}`;
    await page.add(row(`s${search}n`, 0, 5), results);
    await page.answerAll();
    await page.rest();
  }
  for (const map of maps) for (const value of map.values()) if (value instanceof page.window.HTMLElement && !value.isConnected) held.add(value);
  assert.ok(held.size <= 200, `${held.size} cards of earlier searches are held, ${page.document.querySelectorAll('.card').length} are on the page`);
});
