import test from 'node:test';
import assert from 'node:assert/strict';
import { grid, labelOf, libraryOf, tagPage } from '../../helpers/tag-page.mjs';

// A tag type switched on or off in the settings panel, on a page full of cards: the cards on screen change before the
// page is painted again, those just below at the latest right after it, the others in idle time, and what the switch does not concern is not
// built again. The real pipeline and layout run; the switch does what the panel's does (media-tags-settings.ts).

/** Rows of five cards, 220 px apart, on a screen of 768 px: four rows are on it or just below, the fifth begins at 880 px. */
const ROWS = 9, ON_SCREEN = 5 * 5, ALL = ROWS * 5;
const TYPES = { quality: ['qualityTagsEnabled', 'quality-overlay-container', 'quality-overlay-label'], rating: ['ratingTagsEnabled', 'rating-overlay-container', 'rating-tag'] };

async function open(t, { settings = {} } = {}) {
  const labels = Array.from({ length: ROWS }, (_, r) => Array.from({ length: 5 }, (_, i) => `g${r}c${i}`)).flat();
  const page = await tagPage(t, '', { library: libraryOf(labels), settings: { qualityTagsEnabled: true, ratingTagsEnabled: true, ...settings } });
  Object.assign(page.JE, { t: key => key });
  page.JE.core.ui = { injectCss() {}, isScrolling: () => false };
  page.pipeline.getRenderer('probe').isEnabled = () => false;
  // A tag host covers its card's image.
  const read = page.window.Element.prototype.getBoundingClientRect;
  page.hostReads = 0;
  page.window.Element.prototype.getBoundingClientRect = function () {
    if (!this.classList.contains('je-tag-host')) return read.call(this);
    page.hostReads++;
    return read.call(this.closest('.card').querySelector('.cardImageContainer'));
  };
  page.load('core/tag-layout.js');
  page.layout = page.JE.core.tagLayout;
  page.built = [];
  const register = name => {
    const [setting, group, chip] = TYPES[name];
    page.pipeline.registerRenderer(name, {
      isEnabled: () => page.JE.currentSettings[setting],
      renderFromServerCache(host, entry, id) {
        if (page.layout.hasGroup(host, name)) return;
        page.built.push(`${name} ${labelOf(id)}`);
        const overlay = page.document.createElement('div');
        overlay.className = group;
        overlay.innerHTML = `<span class="${chip}">${entry.Name}</span>`;
        page.layout.commitGroup(host, name, overlay);
      },
    });
  };
  register('quality'); register('rating');
  await page.add(`<div class="page">${grid('g', ROWS)}</div>`);
  for (let i = 0; i < 4; i++) { await page.answerAll(); await page.rest(); }
  await page.scrollTo(ROWS * 220 - 700); await page.rest(); await page.answerAll(); await page.rest();
  await page.scrollTo(0); await page.rest();
  return Object.assign(page, {
    /** The group's nodes on the page, in the order of the cards; null for a card without. */
    nodes: name => [...page.document.querySelectorAll('.card')].map(card => card.querySelector(`.je-tag-slot > .${TYPES[name][1]}`)),
    have: name => page.nodes(name).filter(Boolean).length,
    /** The panel's switch, and what runs before the next paint. */
    async flip(name, on) {
      page.JE.currentSettings[TYPES[name][0]] = on;
      page.layout.invalidateSettings();
      page.frames.length = page.idle.length = 0;
      if (on) register(name);
      else {
        page.layout.removeGroupEverywhere(name);
        page.document.querySelectorAll(`.${TYPES[name][1]}`).forEach(el => el.remove());
      }
      page.JE.reinitializeTagLayout();
      await new Promise(resolve => setImmediate(resolve));
    },
  });
}

test('a tag type switched on is on the cards on screen before the next paint, on the others in idle time', async t => {
  const page = await open(t);
  assert.deepEqual([page.have('quality'), page.have('rating')], [ALL, ALL]);
  await page.flip('rating', false);
  assert.equal(page.have('rating'), 0);
  await page.rest();
  page.built.length = 0;
  await page.flip('rating', true);
  assert.equal(page.nodes('rating').slice(0, ON_SCREEN - 5).every(Boolean), true, 'no frame and no idle time was waited for');
  assert.equal(page.have('rating') < ALL, true, 'nor was anything done for the cards further down');
  await page.rest(); await page.scrollTo(ROWS * 220 - 700); await page.rest();
  assert.equal(page.have('rating'), ALL);
  assert.equal(page.built.length, ALL, 'each card drawn once, and only the type switched on');
});

test('the other tags of a card stay the very elements they are when a type comes or goes', async t => {
  const page = await open(t), before = page.nodes('quality');
  for (const on of [false, true]) {
    await page.flip('rating', on);
    await page.rest();
    assert.deepEqual(page.nodes('quality').slice(0, ON_SCREEN - 5).map((node, i) => node === before[i]), Array(ON_SCREEN - 5).fill(true), on ? 'on' : 'off');
  }
});

test('the hosts are measured once for a switch, before anything is changed', async t => {
  const page = await open(t);
  page.hostReads = 0;
  const seen = [], remove = page.window.Element.prototype.remove, box = page.window.Element.prototype.getBoundingClientRect;
  page.window.Element.prototype.remove = function () { seen.push('write'); remove.call(this); };
  page.window.Element.prototype.getBoundingClientRect = function () { if (this.classList.contains('je-tag-host')) seen.push('read'); return box.call(this); };
  page.JE.currentSettings.ratingTagsEnabled = false;
  page.layout.invalidateSettings();
  page.layout.removeGroupEverywhere('rating');
  page.JE.reinitializeTagLayout();
  assert.equal(seen.filter(what => what === 'read').length, ALL);
  assert.equal(seen.lastIndexOf('read') < seen.indexOf('write'), true);
});

test('another setting lays every card out anew: the ones on screen at once, the others in idle time', async t => {
  const page = await open(t), before = page.nodes('quality');
  Object.assign(page.JE.currentSettings, { tagLayoutSettingsVersion: 1, tagDensity: 'compact' });
  page.frames.length = page.idle.length = 0;
  await page.JE.reinitializeTagLayout();
  const anew = () => page.nodes('quality').map((node, i) => !!node && node !== before[i]);
  assert.deepEqual(anew(), [...Array(ON_SCREEN).fill(true), ...Array(ALL - ON_SCREEN).fill(false)]);
  await page.runIdle();
  assert.deepEqual(anew(), Array(ALL).fill(true));
});

test('a switch together with another setting lays the cards out anew', async t => {
  const page = await open(t), before = page.nodes('quality');
  Object.assign(page.JE.currentSettings, { tagLayoutSettingsVersion: 1, tagDensity: 'compact' });
  await page.flip('rating', false);
  assert.equal(page.nodes('quality').slice(0, ON_SCREEN - 5).some((node, i) => node === before[i]), false);
});

test('with the caption strip every card changes at once: it makes the cards taller', async t => {
  const page = await open(t);
  Object.assign(page.JE.currentSettings, { tagLayoutSettingsVersion: 1, tagLayout: 'caption' });
  await page.JE.reinitializeTagLayout();
  assert.deepEqual([...page.document.querySelectorAll('.je-tag-host')].map(host => host.dataset.jeLayout), Array(ALL).fill('caption'));
});

test('a card taken off the page before its turn is laid out when it comes back', async t => {
  const page = await open(t);
  Object.assign(page.JE.currentSettings, { tagLayoutSettingsVersion: 1, tagDensity: 'compact' });
  page.frames.length = page.idle.length = 0;
  await page.JE.reinitializeTagLayout();
  const card = [...page.document.querySelectorAll('.card')].at(-1), list = card.parentElement, node = card.querySelector('.quality-overlay-container');
  card.remove();
  await new Promise(resolve => setImmediate(resolve));
  await page.runIdle();
  assert.equal(card.querySelector('.quality-overlay-container'), node);
  list.append(card);
  await new Promise(resolve => setImmediate(resolve));
  await page.rest();
  assert.notEqual(card.querySelector('.quality-overlay-container'), node);
});

test('stacking corners by hand leaves the slots of the layout alone: it stacks its groups itself', async t => {
  const page = await open(t), slot = page.document.createElement('div');
  page.load('core/tag-renderer-base.js');
  slot.className = 'je-tag-slot';
  slot.innerHTML = '<div data-je-corner="top-left"></div><div data-je-corner="top-left"></div>';
  page.document.body.append(slot);
  let reads = 0;
  for (const child of slot.children) child.getBoundingClientRect = () => { reads++; return { top: 0, bottom: 10, height: 10 }; };
  page.JE.core.tagRenderer.applyCornerStacking(slot);
  assert.deepEqual([reads, slot.children[1].style.transform], [0, '']);
});
