// je-test: with admin-bare-2
// Upstream 1952fa31 on the generated configuration page: the sidebar hides the link to a group its card hides (main
// toggle off, or a showIf condition false), and the settings search waits for 3 characters. How long it waits after a
// letter is ours: as long as the page needed for the last search, at most the 300 ms it is upstream.
// The page runs as the host runs it (bootGenerated): engine, sections, page script.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { config, settle, sharePage } from '../../helpers/admin-config-page.mjs';

const tabButton = (document, id) => document.querySelector(`.jea-nav .jellyfin-tab-button[data-tab="${id}"]`);
/** The group links under one card of a tab's sidebar tree, by text, with whether each is hidden. */
function groupLinks(document, tab, card) {
  const leaf = [...tabButton(document, tab).nextElementSibling.querySelectorAll(':scope > .jea-nav-leaf')].find(a => a.textContent === card);
  assert.ok(leaf, `${tab} › ${card} is in the sidebar`);
  const sub = leaf.nextElementSibling;
  assert.ok(sub?.classList.contains('jea-nav-subtree'), `${card} lists its groups`);
  return Object.fromEntries([...sub.querySelectorAll('.jea-nav-sub')].map(a => [a.textContent, a.hidden]));
}
async function flip(h, id, on) {
  const control = h.document.getElementById(id);
  control.checked = on;
  control.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  await settle(h.window);
}
const page = sharePage();

test('a card whose main toggle is off hides its group links in the sidebar, and shows them again when it is on', async t => {
  const h = await page(t);
  await flip(h, 'spoilerBlurEnabled', true);
  const shown = groupLinks(h.document, 'display', 'Spoiler Guard');
  assert.ok(Object.keys(shown).length >= 2);
  assert.ok(Object.values(shown).every(hidden => hidden === false), JSON.stringify(shown));
  await flip(h, 'spoilerBlurEnabled', false);
  const off = groupLinks(h.document, 'display', 'Spoiler Guard');
  assert.ok(Object.values(off).every(hidden => hidden === true), JSON.stringify(off));
  await flip(h, 'spoilerBlurEnabled', true);
  assert.deepEqual(groupLinks(h.document, 'display', 'Spoiler Guard'), shown);
});

test('a group hidden by its showIf condition loses its sidebar link; the other groups of the card keep theirs', async t => {
  const h = await page(t);
  await flip(h, 'maintenanceModeEnabled', false);
  assert.deepEqual(groupLinks(h.document, 'admin', 'Maintenance Mode'),
    { Messages: true, Action: true, 'Affected users': false, 'Daily schedule': false });
  await flip(h, 'maintenanceModeEnabled', true);
  assert.deepEqual(groupLinks(h.document, 'admin', 'Maintenance Mode'),
    { Messages: false, Action: false, 'Affected users': false, 'Daily schedule': false });
});

test('the search starts at 3 characters, soon after the last keystroke, and waits longer only where it takes longer', async t => {
  const h = await page(t);
  const { document, window } = h;
  const delays = [];
  const original = window.setTimeout;
  window.setTimeout = (fn, ms, ...rest) => { delays.push(ms); return original.call(window, fn, ms, ...rest); };
  const input = document.getElementById('settingsSearchInput');
  const form = document.getElementById('JellyfinEnhancedForm');
  const count = document.getElementById('settingsSearchCount');
  const type = async value => {
    delays.length = 0;
    input.value = value;
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    const debounce = delays[0];
    await settle(window, debounce + 100);
    return debounce;
  };
  assert.ok(await type('re') <= 50);
  assert.equal(form.classList.contains('je-search-mode'), false, 'two letters match most of the page: no search');
  assert.equal(count.textContent, 'Type 3+ characters to search');
  assert.equal(form.querySelectorAll('.je-search-match').length, 0);
  let now = window.performance.now();
  const clock = t.mock.method(window.performance, 'now', () => now += 200);
  await type('ret');
  assert.equal(form.classList.contains('je-search-mode'), true);
  assert.ok(form.querySelectorAll('.je-search-match').length > 0);
  const slow = await type('retr');
  assert.ok(slow >= 200 && slow <= 300, `the last search took 200 ms or more: ${slow}`);
  // A new word starts with letters that are not searched for: what the last search took still counts.
  await type('re');
  const nextWord = await type('ret');
  assert.ok(nextWord >= 200 && nextWord <= 300, `the next word's first search: ${nextWord}`);
  clock.mock.restore();
  await type('retr');
  assert.equal(await type('retry'), 50, 'never less, and no more where a search takes no time');
  await type('re');
  assert.equal(form.classList.contains('je-search-mode'), false, 'back to two letters: the search ends');
  assert.equal(form.querySelectorAll('.je-search-match').length, 0);
});

test('a search reads only the cards that changed since the last one, and finds what was added to them', async t => {
  const h = await page(t);
  const { document, window } = h;
  const form = document.getElementById('JellyfinEnhancedForm');
  const input = document.getElementById('settingsSearchInput');
  const type = async value => {
    input.value = value;
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    await settle(window, 400);
  };
  const cards = () => [...form.querySelectorAll('.jellyfin-tab-content > fieldset:not(.je-search-hidden)')];
  // A card is read by its texts and by what its controls are marked with, which is asked for with this selector.
  let read = [];
  const { querySelectorAll } = window.Element.prototype;
  t.after(() => { window.Element.prototype.querySelectorAll = querySelectorAll; });
  window.Element.prototype.querySelectorAll = function (selector) {
    if (this.tagName === 'FIELDSET' && selector.includes('[data-text]')) read.push(this);
    return querySelectorAll.call(this, selector);
  };
  input.focus();
  await settle(window, 400);
  assert.ok(read.length > 10, 'read while somebody goes for the box');
  read = [];
  await type('request');
  const found = cards();
  assert.ok(found.length > 3);
  assert.equal(read.length, 0, 'and not by the first search');
  await type('requests');
  assert.deepEqual(read.length, 0, 'marks are no change of the words');
  await type('zzqqxx');
  assert.deepEqual(cards(), []);
  read = [];
  // A list that loaded late, a text that changed, and a control that got its id.
  const [first, second, third] = found;
  first.append(Object.assign(document.createElement('p'), { textContent: 'Zzqqxx one' }));
  [...second.querySelectorAll('*')].flatMap(el => [...el.childNodes]).find(node => node.nodeType === 3 && node.data.trim()).data += ' zzqqxx two';
  third.querySelector('input, select').setAttribute('data-text', 'zzqqxx three');
  await type('zzqqxx ');
  assert.deepEqual(cards().filter(card => found.slice(0, 3).includes(card)).length, 3);
  assert.equal(cards().length, 3);
  assert.deepEqual(new Set(read), new Set([first, second, third]), 'only those are read again');
  assert.deepEqual([...form.querySelectorAll('.je-search-match')].map(mark => mark.textContent.toLowerCase()), ['zzqqxx', 'zzqqxx']);
  await type('');
  assert.equal(form.querySelectorAll('.je-search-hidden, .je-search-match').length, 0);
});

test('the search reads every style before it writes its first mark, so the page is laid out once', async t => {
  const h = await page(t);
  const { document, window } = h;
  const form = document.getElementById('JellyfinEnhancedForm');
  const before = form.textContent;
  let reads = 0;
  let readsBetweenMarks = 0;
  const original = window.getComputedStyle;
  t.after(() => { window.getComputedStyle = original; });
  window.getComputedStyle = (...args) => {
    reads += 1;
    if (form.querySelector('.je-search-match')) readsBetweenMarks += 1;
    return original.apply(window, args);
  };
  const input = document.getElementById('settingsSearchInput');
  input.value = 'request';
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  await settle(window, 400);
  const marks = [...form.querySelectorAll('.je-search-match')];
  assert.ok(marks.length > 20, `the word is in many settings: ${marks.length}`);
  assert.ok(marks.every(mark => mark.textContent.toLowerCase() === 'request'));
  assert.ok(reads > 0);
  assert.equal(readsBetweenMarks, 0);
  document.getElementById('settingsSearchClear').click();
  await settle(window, 400);
  assert.equal(form.querySelectorAll('.je-search-match, .je-search-wrap').length, 0);
  assert.equal(form.textContent, before, 'the texts are whole again');
});

test('the stylesheet hides a hidden sidebar link, spaces the cards in search mode, and lets a New badge wrap on a phone', () => {
  const css = readFileSync(join(config, 'jeAdmin.css'), 'utf8');
  // .jea-nav-leaf is display: block, which would show it despite the hidden attribute without this rule.
  assert.match(css, /\.jea-nav-leaf\[hidden\]\s*\{\s*display:\s*none;?\s*\}/);
  // Every block of a tab, not only fieldsets (upstream d9a7fc72): the Overview banner and the dependency banners too.
  assert.match(css, /#JellyfinEnhancedForm\.je-search-mode\s*>\s*\.jellyfin-tab-content\s*>\s*\*\s*\{\s*margin:\s*0 0 20px !important;?\s*\}/);
  const phone = /@media \(max-width: 600px\)\s*\{([^}]*\}[^}]*\}[^}]*\})\s*\}/.exec(css.slice(css.indexOf('.je-new-badge .material-icons')));
  assert.ok(phone, 'a phone-width block after the badge rules');
  assert.match(phone[1], /\.jea-toggle\s*\{\s*flex-wrap:\s*wrap;\s*\}/);
  assert.match(phone[1], /\.jea-toggle > \.je-new-badge\s*\{[^}]*margin-left:\s*0/);
});
