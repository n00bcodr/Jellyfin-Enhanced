import test from 'node:test';
import assert from 'node:assert/strict';
import { card, grid, idOf, labelsIn, libraryOf, row, tagPage } from '../../helpers/tag-page.mjs';

// What the browser keeps of the last visit (pipeline/recent-entries.ts), and what may be drawn from memory: whose it
// is, how long it lasts, and what makes it unusable. Tags the viewer may not see any more must never be drawn from it.

/** A first page load by the same user with these cards, answered; its page, and what the browser kept of it. */
async function visited(t, html, options = {}) {
  const page = await tagPage(t, html, options);
  await page.answerAll();
  await page.rest();
  await page.keep();
  return { page, kept: page.kept() };
}
/** What was kept, with some of the record changed. */
const altered = (kept, change) => JSON.stringify({ ...JSON.parse(kept), ...change });

test('the next page load draws the last visit\'s tags before the server answers, and the answer changes nothing', async t => {
  const html = row('a', 0, 4), library = libraryOf(labelsIn(html));
  const { kept } = await visited(t, html, { library });
  const page = await tagPage(t, html, { library, kept });
  assert.deepEqual(page.tagged(), labelsIn(html), 'drawn from the store');
  assert.deepEqual(page.requests.map(r => r.ids), [labelsIn(html)], 'and asked for behind it');
  const changes = [];
  new page.window.MutationObserver(list => changes.push(...list)).observe(page.document.body, { childList: true, subtree: true, attributes: true });
  await page.answer();
  await page.rest();
  assert.equal(changes.length, 0, 'confirming writes nothing to the page');
  await page.keep();
  assert.equal(page.keptWrites, 0, 'and nothing to the store');
});

test('what changed since the last visit is corrected on its card when the server answers', async t => {
  const html = row('a', 0, 2);
  const { kept } = await visited(t, html, { library: libraryOf('ac0', 'ac1') });
  const page = await tagPage(t, html, { library: { ac0: { Name: 'ac0 tags' }, ac1: { Name: 'better' } }, kept });
  assert.equal(page.tagsOf('ac1'), 'ac1 tags');
  await page.answer();
  assert.deepEqual(['ac0', 'ac1'].map(page.tagsOf), ['ac0 tags', 'better']);
  assert.deepEqual(page.drawn, ['ac0', 'ac1', 'ac1']);
});

test('an item the viewer may not see any more loses its stored tags with the first answer', async t => {
  const { kept } = await visited(t, card('a'), { library: libraryOf('a') });
  const page = await tagPage(t, card('a'), { kept });
  await page.answer();
  await page.runTimers(50);
  page.fallbacks()[0].resolve({ Items: [], StripRevision: 'none' });
  await page.rest();
  assert.equal(page.tagsOf('a'), null);
  await page.keep();
  assert.deepEqual(page.keptEntries(), [], 'and the browser forgets them');
});

for (const [name, { page: options = {}, record = {} }] of Object.entries({
  'another Spoiler Guard strip': { page: { strip: 'g2:other' } },
  'a strip the page load could not name': { page: { strip: null } },
  'an administrator\'s clear': { page: { config: { ClearLocalStorageTimestamp: 5 } } },
  'an older entry schema': { record: { schema: 52 } },
  'more than a week': { record: { savedAt: Date.now() - 8 * 24 * 60 * 60 * 1000 } },
  'another user\'s visit': { page: { user: 'user-b' } },
  'a visit to another server': { record: { scope: 'server-b:user-a' } },
  'a record nobody can read': { record: { entries: 'x' } },
})) test(`stored tags are not drawn after ${name}, and are deleted`, async t => {
  const { kept } = await visited(t, card('a'), { library: libraryOf('a') });
  const page = await tagPage(t, card('a'), { ...options, library: libraryOf('a'), kept: altered(kept, record) });
  assert.equal(page.tagsOf('a'), null);
  assert.equal(page.kept(), null);
  await page.rest();
  assert.equal(page.tagsOf('a'), null, 'nor before the server answered');
  await page.answer();
  assert.equal(page.tagsOf('a'), 'a tags');
});

test('an entry whose strip can change unheard (a guarded series) is never stored, and not drawn from memory after five seconds', async t => {
  const options = { library: libraryOf('guarded', 'plain'), server: { confirm: ['guarded'], stripRevision: 'g2:x' }, strip: 'g2:x' };
  const { page, kept } = await visited(t, card('guarded') + card('plain', [200, 0, 180, 200]), options);
  assert.deepEqual(page.keptEntries(), ['plain']);

  await page.add(card('guarded', [400, 0, 180, 200]));
  assert.equal(page.document.querySelectorAll('.probe-tag').length, 3, 'just answered: drawn');
  page.clock.now += 5000;
  // Watched on another device meanwhile, then marked unwatched: the server strips it again.
  page.library.guarded = { Name: 'stripped' };
  await page.add(card('guarded', [600, 0, 180, 200]));
  assert.equal(page.document.querySelectorAll('.probe-tag').length, 3, 'five seconds later the server is asked first');
  await page.answer();
  assert.deepEqual([...page.document.querySelectorAll(`[data-id="${idOf('guarded')}"] .probe-tag`)].map(el => el.textContent), ['stripped', 'stripped', 'stripped']);

  const next = await tagPage(t, card('guarded') + card('plain', [200, 0, 180, 200]), { ...options, kept });
  assert.deepEqual(next.tagged(), ['plain'], 'the next page load waits with it too');
});

test('a Spoiler Guard strip changed on another device drops everything drawn and stored under the old one', async t => {
  const html = card('a') + card('b', [200, 0, 180, 200]);
  const { kept } = await visited(t, html, { library: libraryOf('a', 'b') });
  const page = await tagPage(t, html, { library: { a: { Name: 'a tags' }, b: { Name: 'stripped' } }, kept, server: { stripRevision: 'g2:new' } });
  assert.equal(page.tagsOf('b'), 'b tags', 'allowed when it was stored, and the page load still said so');
  await page.answer();
  assert.deepEqual(['a', 'b'].map(page.tagsOf), ['a tags', 'stripped']);
  assert.equal(page.kept(), null);
  assert.equal(page.pipeline.tagStripRevision(), 'g2:new');
  assert.deepEqual(page.refreshed[0], null, 'renderers drop all they derived');
  await page.keep();
  assert.equal(JSON.parse(page.kept()).strip, 'g2:new');
});

test('the same change heard from tag-data drops them too', async t => {
  const page = await tagPage(t, card('a') + card('new', [200, 0, 180, 200]), { library: libraryOf('a') });
  await page.answer();
  await page.runTimers(50);
  assert.equal(page.tagsOf('a'), 'a tags');
  page.library.a = { Name: 'stripped' };
  page.server.stripRevision = 'g2:new';
  page.fallbacks()[0].resolve({ Items: [{ Id: idOf('new'), Type: 'Movie' }], StripRevision: 'g2:new' });
  await page.add('');
  assert.equal(page.tagsOf('a'), null);
  await page.answer();
  assert.equal(page.tagsOf('a'), 'stripped');
});

test('changing Spoiler Guard here takes the tags off at once, deletes the stored ones and ignores answers on their way', async t => {
  const { page } = await visited(t, card('a'), { library: libraryOf('a', 'b') });
  await page.add(card('b', [200, 0, 180, 200]));
  const old = page.asks()[0];
  void page.pipeline.invalidateServerCache();
  assert.equal(page.document.querySelectorAll('.probe-tag').length, 0);
  page.library.a = page.library.b = { Name: 'stripped' };
  const late = page.entriesFor({ ids: ['b'] });
  late.items[idOf('b')].Name = 'unguarded';
  old.answered = true;
  old.resolve(late);
  await page.answerAll();
  assert.deepEqual(['a', 'b'].map(page.tagsOf), ['stripped', 'stripped']);
  assert.equal(page.kept(), null);
});

test('signing out drops the user\'s tags from the page, memory and the browser, and an answer on its way is nobody\'s', async t => {
  const { page } = await visited(t, card('a'), { library: libraryOf('a', 'b'), server: { reviewRevision: 'r1', reviewRatings: { 'movie:42': { average: 4.5 } } } });
  await page.add(card('b', [200, 0, 180, 200]));
  const old = page.asks()[0];
  page.library.a = { Name: 'for b' };
  await page.switchUser('user-b');
  assert.equal(page.document.querySelectorAll('.probe-tag').length, 0);
  assert.equal(page.pipeline.peekServerEntry(idOf('a')), null);
  assert.equal(page.pipeline.peekReviewRatings(), null);
  assert.equal(page.pipeline.tagStripRevision(), null);
  assert.equal(page.kept(), null);
  await page.answer(old);
  assert.equal(page.document.querySelectorAll('.probe-tag').length, 0, 'the first user\'s answer draws nothing');
  const asked = page.asks().at(-1);
  assert.equal(asked.path, 'tag-cache/user-b');
  assert.equal(asked.params.get('knownReviews'), null);
  await page.answerAll();
  assert.equal(page.tagsOf('a'), 'for b');
  await page.keep();
  assert.equal(JSON.parse(page.kept()).scope, 'server-a:user-b');
  assert.deepEqual(JSON.parse(page.kept()).entries.map(([, entry]) => entry.Name), ['for b', 'b tags']);
});

test('the browser keeps at most 120 items, those seen last', async t => {
  const html = grid('f', 80), all = labelsIn(html);
  const page = await tagPage(t, html, { library: libraryOf(all) });
  for (let y = 0; y < 80 * 220; y += 660) {
    await page.scrollTo(y);
    await page.answerAll();
    await page.runIdle();
  }
  await page.keep();
  assert.deepEqual(page.keptEntries(), all.slice(-120));
});

test('review averages come back with the last visit, and are replaced by the first answer', async t => {
  const { kept } = await visited(t, card('a'), { library: libraryOf('a'), server: { reviewRevision: 'r1', reviewRatings: { 'movie:42': { average: 4.5 } } } });
  const page = await tagPage(t, card('a'), { library: libraryOf('a'), kept, server: { reviewRevision: 'r2', reviewRatings: { 'movie:42': { average: 3 } } } });
  assert.equal(page.pipeline.peekReviewRatings().get('movie:42'), 4.5);
  const heard = [];
  page.pipeline.onReviewRatingsChanged(keys => heard.push([...keys]));
  await page.answer();
  assert.equal(page.pipeline.peekReviewRatings().get('movie:42'), 3);
  assert.deepEqual(heard, [['movie:42']]);
});

test('the averages of the last visit go when the first answer has none yet, and every review mark is told', async t => {
  const { kept } = await visited(t, card('a'), { library: libraryOf('a'), server: { reviewRevision: 'r1', reviewRatings: { 'movie:42': { average: 4.5 } } } });
  const page = await tagPage(t, card('a'), { library: libraryOf('a'), kept });
  const heard = [];
  page.pipeline.onReviewRatingsChanged(keys => heard.push(keys));
  await page.answer();
  assert.equal(page.pipeline.peekReviewRatings(), null);
  assert.deepEqual(heard, [null]);
});

test('a browser that keeps nothing (full, or not allowed) works from the server alone', async t => {
  const page = await tagPage(t, card('a'), { library: libraryOf('a') });
  page.window.Storage.prototype.setItem = () => { throw new Error('QuotaExceededError'); };
  await page.answer();
  await page.keep();
  assert.equal(page.tagsOf('a'), 'a tags');
  assert.equal(page.kept(), null);
});

test('while the server loads its index, what the last visit left stands and other cards use tag-data', async t => {
  const { kept } = await visited(t, card('a'), { library: libraryOf('a') });
  const page = await tagPage(t, card('a') + card('b', [200, 0, 180, 200]), { kept, server: { ready: false } });
  await page.answer();
  await page.runTimers(50);
  assert.equal(page.tagsOf('a'), 'a tags');
  assert.deepEqual(page.fallbacks().map(r => r.ids), [['b']]);
  assert.deepEqual(page.drawn, ['a'], 'and is not drawn again');
  page.server.ready = true;
  page.library.a = { Name: 'better' };
  await page.add(card('a', [400, 0, 180, 200]));
  await page.answer();
  assert.equal(page.tagsOf('a'), 'better', 'the next look asks again');
});

for (const [what, answer] of [
  ['fails', page => page.fail(503)],
  ['is answered while the server still loads its index', async page => { page.server.ready = false; await page.answer(); page.server.ready = true; }],
]) test(`a page with nothing but tags of the last visit, whose first question ${what}: it is asked again after each pause, until the server says what they are now`, async t => {
  const { kept } = await visited(t, card('a'), { library: libraryOf('a') });
  const page = await tagPage(t, card('a'), { library: { a: { Name: 'better' } }, kept });
  const start = page.clock.now, asked = () => page.requests.map(({ at }) => (at - start) / 1000);
  await answer(page); await page.pass(29_000);
  assert.deepEqual([asked(), page.tagsOf('a')], [[0], 'a tags'], 'not at once');
  await page.pass(1000);
  assert.deepEqual(asked(), [0, 30]);
  await answer(page); await page.pass(60_000);
  assert.deepEqual([asked(), page.tagsOf('a')], [[0, 30, 90], 'a tags']);
  await page.answer(); await page.rest();
  assert.equal(page.tagsOf('a'), 'better');
  await page.pass(3_600_000);
  assert.equal(asked().length, 3, 'nothing waits any more');
});

test('a page with nothing but tags of the last visit, whose card is taken off while its item waits for an answer: it is not asked for any more', async t => {
  const { kept } = await visited(t, card('a'), { library: libraryOf('a') });
  const page = await tagPage(t, card('a'), { kept });
  await page.fail(503);
  page.document.querySelector('.card').remove();
  await page.pass(3_600_000);
  assert.deepEqual(page.asks(), []);
});
