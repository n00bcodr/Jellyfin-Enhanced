// What the Leaving Soon page asks for and what it changes on screen. Counted, not timed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../../helpers/harness.mjs';
import { keptFixture, liveFixture } from '../../helpers/live.mjs';
import { people, scrolling } from '../../helpers/on-screen.mjs';
import { settle } from '../../helpers/runtime/clock.mjs';

const film = id => ({ id: String(id).padStart(32, '0'), name: `Film ${id}`, type: 'Movie', year: 2026, deleteAt: Date.now() + 5 * 86_400_000 });
/** The page over `answer.items` (`wait`: once that resolves; `fails`: instead), with the calls it made. `browser`: what it kept. */
function leavingSoon(t, answer, browser = keptFixture()) {
  const calls = [], who = people(), screen = scrolling();
  const h = createHarness({ html: '<div id="host"></div>', JE: { pluginConfig: { LeavingSoonPageEnabled: true, LeavingSoonProvider: 'maintainerr' }, t: key => key, session: who.session, live: { ...liveFixture().live, kept: browser } },
    apiClient: { getCurrentUser: async () => ({ Policy: {} }), ajax: async ({ url }) => { calls.push(new URL(url).pathname); await answer.wait?.promise; if (answer.fails) throw answer.fails; return { provider: 'maintainerr', admin: false, canRequest: false, actions: !!answer.actions, requests: [], mine: [], items: structuredClone(answer.items) }; } } });
  t.after(() => h.close());
  h.window.IntersectionObserver = screen.IntersectionObserver;
  for (const file of ['enhanced/config.js', 'core/ui-kit.js', 'core/dom-observer.js', 'tags/tag-item-menu.js', 'extras/leavingsoon-page.js']) h.load(file);
  const host = h.document.getElementById('host');
  return { calls, who, screen, host, page: h.JE.leavingSoonPage, names: () => [...host.querySelectorAll('.je-ls-name')] };
}

test('Leaving soon: prepared once, and a refresh that brings nothing new touches no card', async t => {
  const answer = { items: [film(1), film(2)] }, { calls, host, page, names } = leavingSoon(t, answer);
  page.prepare(); page.prepare(); page.renderForCustomTab(host, false); await settle();
  assert.equal(calls.length, 1);
  const cards = names(); assert.equal(cards.length, 2);
  page.renderForCustomTab(host, true); await settle();
  assert.equal(calls.length, 2);
  assert.deepEqual(names(), cards, 'the same cards');
  answer.items = [film(2)]; page.renderForCustomTab(host, true); await settle();
  assert.deepEqual(names().map(name => name.textContent), ['Film 2']);
});

test('Leaving soon: of 200 films only those near the screen are drawn; a changed list keeps as many as were there', async t => {
  const answer = { items: Array.from({ length: 200 }, (_, i) => film(i)) }, { host, page, screen, who, names } = leavingSoon(t, answer);
  page.renderForCustomTab(host, false); await settle();
  assert.equal(names().length, 48);
  assert.match(host.querySelector('.je-page-count').textContent, /^200 /, 'the count is of all of them');
  screen.scroll(); assert.equal(names().length, 96);
  answer.items = answer.items.slice(1); page.renderForCustomTab(host, true); await settle();
  assert.deepEqual([names().length, names()[0].textContent, screen.watching], [96, 'Film 1', 1]);
  for (let i = 0; i < 5; i++) screen.scroll();
  assert.deepEqual([names().length, screen.watching], [199, 0]);
  page.renderForCustomTab(host, false); await settle(); assert.equal(screen.watching, 1);
  who.change(); assert.deepEqual([names().length, screen.watching], [0, 0], 'nothing stays for the next user');
});

test('Leaving soon: the next page load opens with the list, on which nothing can be done until the server has said it again', async t => {
  const browser = keptFixture(), items = [film(1), film(2)];
  const first = leavingSoon(t, { items, actions: true }, browser);
  first.page.renderForCustomTab(first.host, false); await settle();
  const answer = { items, actions: true, wait: deferred() }, second = leavingSoon(t, answer, browser);
  second.page.renderForCustomTab(second.host, false);
  const cards = second.names(), buttons = () => [...second.host.querySelectorAll('.je-ls-actions button')].map(button => button.disabled);
  assert.deepEqual([cards.map(card => card.textContent), buttons()], [['Film 1', 'Film 2'], [true, true, true, true]], 'drawn before anything was answered');
  answer.wait.resolve(); await settle();
  assert.deepEqual(second.names(), cards, 'the same cards');
  assert.deepEqual(buttons(), [false, false, false, false]);
});

test('Leaving soon: a failure leaves the list under the notice, a refusal takes it away', async t => {
  const browser = keptFixture(), items = [film(1)];
  const first = leavingSoon(t, { items }, browser);
  first.page.renderForCustomTab(first.host, false); await settle();
  const answer = { items, fails: { status: 503 } }, { host, page, names } = leavingSoon(t, answer, browser);
  page.renderForCustomTab(host, false); await settle();
  const line = () => host.querySelector('.je-not-updated');
  assert.deepEqual([names().length, line().hidden, line().textContent], [1, false, 'leavingsoon_unavailable']);
  answer.fails = null; page.renderForCustomTab(host, true); await settle();
  assert.deepEqual([names().length, line().hidden], [1, true]);
  answer.fails = { status: 403 }; page.renderForCustomTab(host, true); await settle();
  assert.deepEqual([names().length, host.textContent, browser.rows.size], [0, 'leavingsoon_unavailablediscovery_retry', 0], 'also for the next page load');
});
test('Leaving soon: what was said before a right or a setting changed does not outlast a failure', async t => {
  const browser = keptFixture(), answer = { items: [film(1)] }, { host, page, names } = leavingSoon(t, answer, browser);
  page.renderForCustomTab(host, false); await settle();
  browser.since = Infinity;
  answer.fails = { status: 503 }; page.renderForCustomTab(host, true); await settle();
  assert.deepEqual([names().length, host.textContent], [0, 'leavingsoon_unavailablediscovery_retry']);
});
