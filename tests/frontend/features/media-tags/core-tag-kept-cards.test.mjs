import test from 'node:test';
import assert from 'node:assert/strict';
import { card, idOf, labelOf, libraryOf, row, tagPage } from '../../helpers/tag-page.mjs';

// jellyfin-web builds a page anew each time it is opened. The finished tags of the cards that leave are put into the
// new cards of the same items at the same spot (pipeline/kept-cards.ts, layout/moved-cards.ts): never when drawing
// them now would give anything else.

const HOME = 'indexPage', FILMS = 'moviesPage';
const pageOf = (id, cards) => `<div class="page" id="${id}"><div class="itemsContainer">${cards}</div></div>`;
/** The same four cards on a phone or a TV: without the layer for a mouse over the image. */
const TOUCH = [0, 1, 2, 3].map(i => card(`ac${i}`, [i * 200, 0, 180, 200], { hover: false })).join('');

/** A page with the real pipeline and the real layout controller; its one renderer draws the group "quality". */
async function open(t, { labels = ['ac0', 'ac1', 'ac2', 'ac3'], ...options } = {}) {
  const page = await tagPage(t, '', { library: libraryOf(labels), ...options });
  Object.assign(page.JE, { t: key => key });
  page.JE.core.ui = { injectCss() {}, isScrolling: () => false };
  page.load('core/tag-layout.js');
  page.layout = page.JE.core.tagLayout;
  page.returned = [];
  page.enabled = true;
  page.pipeline.registerRenderer('quality', {
    isEnabled: () => page.enabled,
    renderFromServerCache(host, entry, id) {
      page.drawn.push(labelOf(id));
      const overlay = page.document.createElement('div');
      overlay.className = 'quality-overlay-container';
      overlay.innerHTML = `<span class="quality-overlay-label">${entry.Name}</span>`;
      if (page.layout.commitGroup(host, 'quality', overlay)) host.closest('.card').dataset.jeQualityTagged = '1';
    },
    returned: (host, entry, id) => page.returned.push([labelOf(id), entry.Name]),
  });
  page.pipeline.getRenderer('probe').isEnabled = () => false;
  await page.runIdle();
  return Object.assign(page, {
    hosts: () => [...page.document.querySelectorAll('.je-tag-host')],
    texts: () => [...page.document.querySelectorAll('.card')].map(el => el.querySelector('.je-tag-slot .quality-overlay-label')?.textContent ?? null),
    /** Another page takes the place of the one shown, as jellyfin-web does it: the old one goes, the new one is built. */
    async show(id, cards) {
      await page.navigate(`#/${id}`);
      page.document.querySelector('.page')?.remove();
      await page.add(pageOf(id, cards));
    },
  });
}
/** Home with its tags drawn, then another page. */
async function visited(t, { cards = row('a', 0, 4), ...options } = {}) {
  const page = await open(t, options);
  await page.show(HOME, cards);
  await page.answerAll();
  await page.rest();
  assert.deepEqual(page.texts(), ['ac0 tags', 'ac1 tags', 'ac2 tags', 'ac3 tags']);
  page.first = page.hosts();
  await page.show(FILMS, '');
  page.drawn.length = 0;
  page.reads = page.boxReads;
  return page;
}

test('going back to a page shows the very tags it had: none drawn, no frame or idle time waited for', async t => {
  const page = await visited(t);
  page.idle.length = page.frames.length = 0;
  await page.show(HOME, row('a', 0, 4));
  assert.deepEqual(page.texts(), ['ac0 tags', 'ac1 tags', 'ac2 tags', 'ac3 tags']);
  assert.deepEqual(page.hosts().map(host => page.first.indexOf(host)), [0, 1, 2, 3], 'the same elements');
  assert.deepEqual([page.drawn.length, page.boxReads - page.reads], [0, 4], 'each card is only looked for on the screen');
  assert.deepEqual(page.returned.map(([label]) => label), ['ac0', 'ac1', 'ac2', 'ac3'], 'each renderer can bring its part up to date');
  const cards = [...page.document.querySelectorAll('.card')];
  assert.equal(cards.every(el => el.dataset.jeQualityTagged === '1'), true, 'the marks are on the new cards');
  assert.equal(cards.every(el => el.querySelector('.je-tag-host').nextElementSibling.classList.contains('cardOverlayContainer')), true, 'under the overlay, as when drawn');
  // And again: they are kept each time they leave.
  await page.show(FILMS, '');
  await page.show(HOME, row('a', 0, 4));
  assert.deepEqual([page.drawn.length, page.hosts()[0]], [0, page.first[0]]);
});

test('on a phone and a TV going back shows the very tags the page had, too', async t => {
  const page = await visited(t, { cards: TOUCH });
  page.idle.length = page.frames.length = 0;
  await page.show(HOME, TOUCH);
  assert.deepEqual([page.texts(), page.drawn], [['ac0 tags', 'ac1 tags', 'ac2 tags', 'ac3 tags'], []]);
  assert.deepEqual(page.hosts().map(host => page.first.indexOf(host)), [0, 1, 2, 3], 'the same elements');
  assert.equal(page.hosts().every(host => host === host.closest('.cardScalable').lastElementChild), true, 'last in the card, as when drawn');
  assert.deepEqual(page.returned.map(([label]) => label), ['ac0', 'ac1', 'ac2', 'ac3']);
});

test('on a phone and a TV, too, tags do not go back where they would be wrong', async t => {
  /** Home was gone back to once, with the tags it had, and is left again. */
  const twice = async t => {
    const page = await visited(t, { cards: TOUCH });
    await page.show(HOME, TOUCH);
    assert.deepEqual([page.hosts()[0] === page.first[0], page.drawn.length], [true, 0], 'they do go back');
    await page.show(FILMS, '');
    return page;
  };
  await t.test('another user', async t => {
    const page = await twice(t);
    await page.switchUser('user-b');
    await page.show(HOME, TOUCH);
    assert.deepEqual(page.texts(), [null, null, null, null]);
  });
  await t.test('Spoiler Guard changed here', async t => {
    const page = await twice(t);
    await page.pipeline.invalidateServerCache();
    await page.show(HOME, TOUCH);
    assert.deepEqual(page.texts(), [null, null, null, null]);
  });
  await t.test('another answer for one title', async t => {
    const page = await twice(t);
    page.clock.now += 60_000;
    page.library.ac1.Name = 'edited';
    await page.show(FILMS, card('ac1'));
    await page.answer();
    page.drawn.length = 0;
    await page.show(HOME, TOUCH);
    assert.deepEqual([page.texts(), page.drawn], [['ac0 tags', 'edited', 'ac2 tags', 'ac3 tags'], ['ac1']]);
  });
  await t.test('a changed setting', async t => {
    const page = await twice(t);
    Object.assign(page.JE.currentSettings, { tagLayoutSettingsVersion: 1, tagDensity: 'compact' });
    page.layout.invalidateSettings();
    await page.show(HOME, TOUCH);
    assert.equal(page.drawn.length, 4);
  });
  await t.test('Jellyfin was switched from its layout for phones to the one for TVs', async t => {
    const page = await twice(t), root = page.document.documentElement;
    root.className = 'layout-mobile';
    await page.show(HOME, TOUCH);
    await page.rest(); await page.show(FILMS, '');
    page.drawn.length = 0;
    root.className = 'layout-tv';
    await page.show(HOME, TOUCH);
    assert.equal(page.drawn.length, 4);
  });
  await t.test('the card was used again for another title', async t => {
    const page = await twice(t);
    page.library.b = { Name: 'b tags' };
    await page.show(HOME, TOUCH);
    page.document.querySelector('.card').dataset.id = idOf('b');
    await page.add(''); await page.rest(); await page.answerAll(); await page.rest();
    assert.deepEqual(page.texts(), ['b tags', 'ac1 tags', 'ac2 tags', 'ac3 tags']);
    await page.show(FILMS, '');
    await page.show(HOME, TOUCH);
    assert.deepEqual(page.texts(), ['ac0 tags', 'ac1 tags', 'ac2 tags', 'ac3 tags']);
    assert.equal(page.document.querySelectorAll('.je-tag-host').length, 4);
  });
  await t.test('a list row', async t => {
    const page = await twice(t), list = `<div class="listItem listItem-largeImage" data-id="${idOf('ac0')}" data-type="Movie"><div class="listItemImage listItemImage-large" data-rect="0,0,180,200"></div></div>`;
    const tags = () => [...page.document.querySelectorAll('.listItem .je-tag-slot .quality-overlay-label')].map(el => el.textContent);
    for (let visit = 0; visit < 2; visit++) {
      page.drawn.length = 0;
      await page.show(HOME, list);
      assert.deepEqual([tags(), page.drawn], [['ac0 tags'], ['ac0']]);
      await page.show(FILMS, '');
    }
  });
});

test('the tags of a card that came back are asked for again when they are due, and drawn anew when the answer is another', async t => {
  const page = await visited(t);
  page.clock.now += 60_000;
  page.library.ac1.Name = 'edited';
  await page.show(HOME, row('a', 0, 4));
  assert.deepEqual(page.asks().map(r => r.ids), [['ac0', 'ac1', 'ac2', 'ac3']]);
  await page.look();
  await page.answer();
  assert.deepEqual(page.texts(), ['ac0 tags', 'edited', 'ac2 tags', 'ac3 tags']);
  assert.deepEqual(page.drawn, ['ac1']);
});

test('tags are not put back once their item has another answer', async t => {
  const page = await visited(t);
  page.clock.now += 60_000;
  page.library.ac1.Name = 'edited';
  await page.show(FILMS, card('ac1'));
  await page.answer();
  page.drawn.length = 0;
  await page.show(HOME, row('a', 0, 4));
  assert.deepEqual(page.texts(), ['ac0 tags', 'edited', 'ac2 tags', 'ac3 tags']);
  assert.deepEqual(page.drawn, ['ac1']);
});

test('nothing kept outlives its user', async t => {
  const page = await visited(t);
  await page.switchUser('user-b');
  await page.show(HOME, row('a', 0, 4));
  assert.deepEqual(page.texts(), [null, null, null, null], 'not before the server has answered this user');
  for (const label of Object.keys(page.library)) page.library[label].Name = `${label} for b`;
  await page.answerAll();
  assert.deepEqual(page.texts(), ['ac0 for b', 'ac1 for b', 'ac2 for b', 'ac3 for b']);
  assert.equal(page.hosts().some(host => page.first.includes(host)), false);
});

test('nothing kept outlives a Spoiler Guard change, made here or on another device', async t => {
  await t.test('here', async t => {
    const page = await visited(t);
    await page.pipeline.invalidateServerCache();
    await page.show(HOME, row('a', 0, 4));
    assert.deepEqual(page.texts(), [null, null, null, null]);
  });
  await t.test('elsewhere: the next answer says so', async t => {
    const page = await visited(t);
    page.server.stripRevision = 'other';
    await page.show(FILMS, card('b'));
    await page.answer();
    await page.show(HOME, row('a', 0, 4));
    assert.deepEqual(page.texts(), [null, null, null, null]);
  });
});

test('tags whose guard can change unheard are put back within five seconds; later the server is asked first', async t => {
  const page = await visited(t, { server: { confirm: ['ac0'] } });
  page.clock.now += 6_000;
  await page.show(HOME, row('a', 0, 4));
  assert.deepEqual(page.texts(), [null, 'ac1 tags', 'ac2 tags', 'ac3 tags']);
  await page.answer();
  await page.runIdle();
  assert.deepEqual(page.texts()[0], 'ac0 tags');
  assert.deepEqual([page.drawn, page.hosts()[0]], [[], page.first[0]], 'the same answer: the same tags');
});

test('a changed setting has every card drawn again', async t => {
  await t.test('the layout\'s', async t => {
    const page = await visited(t);
    Object.assign(page.JE.currentSettings, { tagLayoutSettingsVersion: 1, tagDensity: 'compact' });
    page.layout.invalidateSettings();
    await page.show(HOME, row('a', 0, 4));
    assert.equal(page.drawn.length, 4);
  });
  await t.test('a group switched off', async t => {
    const page = await visited(t);
    page.layout.removeGroupEverywhere('quality');
    page.enabled = false;
    page.pipeline.getRenderer('probe').isEnabled = () => true;
    await page.show(HOME, row('a', 0, 4));
    assert.deepEqual(page.texts(), [null, null, null, null]);
  });
  await t.test('a tag type\'s', async t => {
    const page = await visited(t);
    page.pipeline.clearProcessed();
    await page.show(HOME, row('a', 0, 4));
    assert.equal(page.drawn.length, 4);
  });
});

test('tags go back only to the spot they were drawn for: another page, row, kind of card or link has its own', async t => {
  const page = await visited(t);
  await page.show(FILMS, row('a', 0, 4));
  assert.equal(page.drawn.length, 4, 'another page');
  page.drawn.length = 0;
  await page.show(HOME, card('ac0', undefined, { cls: 'backdropCard' }));
  assert.deepEqual(page.drawn, ['ac0'], 'another kind of card');
  await page.show(FILMS, '');
  page.drawn.length = 0;
  await page.navigate('#/home');
  page.document.querySelector('.page').remove();
  await page.add(`<div class="page" id="${HOME}"><div class="verticalSection section1"><div class="itemsContainer">${row('a', 0, 4)}</div></div></div>`);
  assert.equal(page.drawn.length, 4, 'another row');
});

test('a card that Hidden Content hides gets no kept tags', async t => {
  const page = await visited(t);
  await page.show(HOME, card('ac0', undefined, { cls: 'je-hidden' }));
  assert.deepEqual(page.texts(), [null]);
});

test('a row that is only moved on the page keeps its tags where they are', async t => {
  const page = await open(t);
  await page.show(HOME, row('a', 0, 4));
  await page.answerAll();
  await page.rest();
  const before = page.hosts(), list = page.document.querySelector('.itemsContainer');
  page.document.querySelector('.page').append(list);
  list.append(list.firstElementChild);
  await page.rest();
  assert.deepEqual(page.hosts().map(host => before.indexOf(host)), [1, 2, 3, 0]);
  assert.equal(page.drawn.length, 4);
});

test('no more than two hundred cards\' tags are kept, the last ones that left', async t => {
  const labels = Array.from({ length: 230 }, (_, i) => `k${i}`), html = labels.map((label, i) => card(label, [(i % 10) * 90, Math.floor(i / 10) * 30, 80, 25])).join('');
  const page = await open(t, { labels });
  await page.show(HOME, html);
  // (The third request goes out once one of the first two has been answered.)
  for (let i = 0; i < 3; i++) { await page.answerAll(); await page.rest(); }
  assert.equal(page.texts().filter(Boolean).length, 230);
  await page.show(FILMS, '');
  page.drawn.length = 0;
  await page.show(HOME, html);
  await page.rest();
  assert.deepEqual(page.drawn, labels.slice(0, 30));
});

for (const [where, cards] of [['', row('a', 0, 4)], [', on a phone and a TV', TOUCH]]) test(`nothing of a page stays in memory with the tags kept from it: no state of the pointer, no wait, no size${where}`, async t => {
  const page = await open(t);
  await page.show(HOME, cards);
  await page.answerAll();
  await page.rest();
  const [host] = page.hosts();
  host.dataset.jeLive = '1';
  await page.show(FILMS, '');
  assert.equal(host.parentNode, null, 'off its card, so the old page can go');
  assert.equal(host.hasAttribute('data-je-live'), false);
  assert.equal(page.layout.idleStats().waiting, 0);
});
