// What the Activity page asks for and what it changes on screen: opened from what is known, read once, touched only where something changed. Counted, not timed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../../helpers/harness.mjs';
import { keptFixture } from '../../helpers/live.mjs';
import { changesIn, people, scrolling } from '../../helpers/on-screen.mjs';
import { advance, settle } from '../../helpers/runtime/clock.mjs';

const play = (id, more = {}) => ({ ActivityType: 'Watched', UserId: 'u', UserName: 'Pat', Timestamp: Date.now() - 3_600_000, Item: { Id: id, Name: id }, Progress: 0.5, ...more });
function activity(t, answer, config = {}, browser = undefined) {
  const calls = [], who = people();
  const h = createHarness({ html: '<main></main>', apiClient: { getCurrentUserId: () => 'u', getImageUrl: id => `http://jellyfin.test/${id}` },
    JE: { ...(browser && { live: { kept: browser } }), pluginConfig: { ActivityFeedEnabled: true, ActivityFeedShowWatched: true, ...config }, t: () => '', session: who.session,
      core: { ui: { skeletonGridHtml: () => '<i class="placeholder"></i>' }, api: { plugin: async path => { calls.push(path); return structuredClone(await answer(path)); } } } } });
  t.after(() => h.close());
  h.load('extras/activity-page.js');
  const host = h.document.querySelector('main');
  return { ...h, host, calls, changeUser: who.change, page: h.JE.activityPage, names: () => [...host.querySelectorAll('.je-activity-item-name')].map(name => name.textContent) };
}

test('Activity: what the pointer asked for is what the opened page shows, asked once', async t => {
  const h = activity(t, () => ({ items: [play('a')] }));
  h.page.prepare(); h.page.prepare();
  await h.page.renderForCustomTab(h.host, false);
  assert.deepEqual([h.names(), h.calls.length], [['a'], 1]);
});
test('Activity: an answer asked for by the last user, too old, or failed is not the opened page\'s', async t => {
  let answer = () => ({ items: [play('theirs')] });
  const h = activity(t, () => answer());
  h.page.prepare(); await settle(); h.changeUser();
  answer = () => ({ items: [play('mine')] });
  await h.page.renderForCustomTab(h.host, false);
  assert.deepEqual([h.names(), h.calls.length], [['mine'], 2]);

  h.page.prepare(); await settle(); await advance(10_000);
  answer = () => ({ items: [play('later')] });
  await h.page.renderForCustomTab(h.host, false);
  assert.deepEqual([h.names(), h.calls.length], [['later'], 4]);

  answer = () => { throw Error('offline'); };
  h.page.prepare(); await settle();
  answer = () => ({ items: [play('back')] });
  await h.page.renderForCustomTab(h.host, false);
  assert.deepEqual([h.names(), h.calls.length], [['back'], 6]);
});
test('Activity: what was asked for before the Spoiler Guard changed is not the opened page\'s', async t => {
  let name = 'Who did it';
  const h = activity(t, () => ({ items: [play(name)] }));
  const change = () => { h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed')); };
  for (const next of ['Episode 2', 'Episode 3']) {
    h.page.prepare(); await settle(); name = next; change();
    await h.page.renderForCustomTab(h.host, false);
    assert.deepEqual(h.names(), [next]);
  }
  assert.equal(h.calls.length, 4);
});
test('Activity: coming back shows what was there, and only a new event is drawn', async t => {
  let items = [play('a'), play('b')];
  const next = deferred(); let hold = false;
  const h = activity(t, async () => { if (hold) await next.promise; return { items }; });
  await h.page.renderForCustomTab(h.host, false);
  h.page.pause();
  const rows = [...h.host.querySelectorAll('.je-activity-row')], changes = changesIn(h, h.host);

  await h.page.renderForCustomTab(h.host, true); await settle();
  assert.equal(changes.length, 0, 'an unchanged feed is not touched');

  items = [play('c'), ...items]; hold = true;
  const coming = h.page.renderForCustomTab(h.host, true);
  assert.deepEqual(h.names(), ['a', 'b'], 'before the server has answered');
  next.resolve(); await coming; await settle();
  assert.deepEqual(h.names(), ['c', 'a', 'b']);
  assert.deepEqual([...h.host.querySelectorAll('.je-activity-row')].slice(1), rows, 'the known rows keep their elements');
});
test('Activity: a refresh that fails says so and never shows an empty history', async t => {
  let fails = false;
  const h = activity(t, () => { if (fails) throw Error('offline'); return { items: [play('a')] }; });
  await h.page.renderForCustomTab(h.host, false);
  fails = true;
  await h.page.renderForCustomTab(h.host, true); await settle();
  assert.ok(h.names().length === 1 || h.host.querySelector('[role="alert"]'));
  assert.doesNotMatch(h.host.textContent, /No recent activity/);
});
test('Activity: a playing stream moves its bar and its time left, nothing else', async t => {
  let position = 0;
  const h = activity(t, path => path.includes('sessions') ? [{ UserId: 'u', UserName: 'Pat', PlayState: { PositionTicks: position }, NowPlayingItem: { Id: 'm', Name: 'Film', RunTimeTicks: 36_000_000_000 } }] : { items: [] },
    { ActiveStreamsEnabled: true, ActivityFeedShowActiveStreams: true });
  await h.page.renderForCustomTab(h.host, false);
  const row = h.host.querySelector('.je-activity-row'), changes = changesIn(h, h.host);
  position = 9_000_000_000; await advance(15_000); await settle();
  assert.equal(h.host.querySelector('.je-activity-row'), row);
  assert.equal(row.querySelector('.je-activity-progress-fill').style.width, '25%');
  assert.ok(changes.length > 0 && changes.every(change => (change.target.closest ? change.target : change.target.parentElement).closest('.je-activity-meta, .je-activity-progress')));
  changes.length = 0; await advance(15_000); await settle();
  assert.equal(changes.length, 0, 'a paused one is not touched');
  h.page.pause(); const asked = h.calls.length;
  await advance(60_000);
  assert.equal(h.calls.length, asked, 'nothing is asked while the page is not shown');
});
test('Activity: "nothing is playing" is written once, not at every poll', async t => {
  let streams = [];
  const h = activity(t, path => path.includes('sessions') ? streams : { items: [] }, { ActiveStreamsEnabled: true, ActivityFeedShowActiveStreams: true });
  await h.page.renderForCustomTab(h.host, false);
  const changes = changesIn(h, h.host), asked = h.calls.length;
  await advance(15_000); await settle();
  assert.deepEqual([h.calls.length - asked, changes.length], [1, 0]);
  streams = [{ UserId: 'u', UserName: 'Pat', PlayState: { PositionTicks: 0 }, NowPlayingItem: { Id: 'm', Name: 'Film', RunTimeTicks: 36_000_000_000 } }];
  await advance(15_000); await settle();
  assert.match(h.host.textContent, /Film/); assert.doesNotMatch(h.host.textContent, /No Active Streams|active_streams_none/);
});
test('Activity: left and opened again while it loads, one timer asks for the streams, and it ends with the page', async t => {
  let held = deferred();
  const h = activity(t, async path => { if (path.includes('sessions')) return []; await held?.promise; return { items: [play('a')] }; }, { ActiveStreamsEnabled: true, ActivityFeedShowActiveStreams: true });
  const count = part => h.calls.filter(path => path.includes(part)).length;
  const first = h.page.renderForCustomTab(h.host, false); h.page.pause();
  const second = h.page.renderForCustomTab(h.host, true);
  held.resolve(); held = null; await first; await second;
  let before = count('sessions'); await advance(15_000); await settle();
  assert.equal(count('sessions') - before, 1);

  h.changeUser(); await h.page.renderForCustomTab(h.host, false);
  await advance(15_000); await settle();
  before = count('/activity');
  h.host.querySelector('.je-page-refresh').click(); await settle();
  assert.equal(count('/activity') - before, 1, 'Refresh still works on the page built after that');
});
test('Activity: streams this viewer was refused are asked for again at the next visit, not before', async t => {
  let refused = true;
  const h = activity(t, path => {
    if (!path.includes('sessions')) return { items: [] };
    if (refused) throw Object.assign(Error('refused'), { status: 404 });
    return [{ UserId: 'u', UserName: 'Pat', PlayState: { PositionTicks: 0 }, NowPlayingItem: { Id: 'm', Name: 'Film' } }];
  }, { ActiveStreamsEnabled: true, ActivityFeedShowActiveStreams: true });
  const sections = () => [...h.host.querySelectorAll('.je-activity-section')].filter(section => !section.hidden).length;
  await h.page.renderForCustomTab(h.host, false);
  const asked = h.calls.length;
  assert.equal(sections(), 1); await advance(60_000); assert.equal(h.calls.length, asked);
  refused = false; h.page.pause(); await h.page.renderForCustomTab(h.host, true);
  assert.equal(sections(), 2); assert.match(h.host.textContent, /Film/);
});

test('Activity: a server that does not answer takes nothing off the page and the page says so; a refusal does', async t => {
  let answer = path => (path.includes('sessions') ? [{ UserId: 'u', UserName: 'Pat', NowPlayingItem: { Id: 's', Name: 'On now' }, PlayState: {} }] : { items: [play('a')] });
  const h = activity(t, path => answer(path), { ActiveStreamsEnabled: true, ActivityFeedShowActiveStreams: true }, keptFixture());
  const said = () => h.host.querySelector('.je-not-updated:not([hidden])')?.textContent;
  await h.page.renderForCustomTab(h.host, false);
  assert.deepEqual([h.names(), said()], [['On now', 'a'], undefined]);
  const good = answer;
  answer = () => { throw Object.assign(Error('starting'), { status: 503 }); };
  h.host.querySelector('.je-page-refresh').click(); await settle();
  assert.deepEqual(h.names(), ['On now', 'a']);
  assert.equal(said()?.trim(), 'Failed to load recent activity.');
  answer = good;
  h.host.querySelector('.je-page-refresh').click(); await settle();
  assert.equal(said(), undefined);
  answer = () => { throw Object.assign(Error('no'), { status: 403 }); };
  h.host.querySelector('.je-page-refresh').click(); await settle();
  assert.deepEqual([h.names(), said()], [[], undefined]);
});
test('Activity: what others watch is not kept in the browser', async t => {
  const browser = keptFixture(), first = activity(t, () => ({ items: [play('a')] }), {}, browser);
  await first.page.renderForCustomTab(first.host, false);
  assert.deepEqual([first.names(), browser.rows.size], [['a'], 0]);
  const next = activity(t, () => deferred().promise, {}, browser);
  void next.page.renderForCustomTab(next.host, false);
  assert.deepEqual(next.names(), []);
});
test('Activity: what was said before a right or a setting changed does not outlast a failure', async t => {
  let answer = () => ({ items: [play('a')] });
  const browser = keptFixture(), h = activity(t, path => answer(path), {}, browser);
  await h.page.renderForCustomTab(h.host, false);
  browser.since = Infinity;
  answer = () => { throw Object.assign(Error('starting'), { status: 503 }); };
  h.host.querySelector('.je-page-refresh').click(); await settle();
  assert.deepEqual(h.names(), []);
});

/** The page on a phone, with `count` entries, each on a day of its own. */
async function onPhone(t, count, more = {}, config = {}) {
  const view = scrolling(), entries = Array.from({ length: count }, (_, day) => play(`t${day}`, { Timestamp: Date.now() - day * 86_400_000, ...more }));
  let items = entries;
  const h = activity(t, () => ({ items }), config);
  Object.assign(h.window, { innerWidth: 390, innerHeight: 844, IntersectionObserver: view.IntersectionObserver });
  await h.page.renderForCustomTab(h.host, false);
  return { ...h, view, entries, serve: next => { items = next; }, all: () => { while (h.names().length < 200 && view.watching) view.scroll(); },
    more: () => h.host.querySelector('.je-activity-more button'), rows: () => h.host.querySelectorAll('.je-activity-row') };
}
test('Activity: the rows on the screen are made at once and the others as somebody scrolls down to them, after Show more too', async t => {
  const h = await onPhone(t, 45), first = h.rows().length;
  assert.ok(first >= 7 && first <= 10, `${first} rows were made for a screen of 844 px`);
  h.all();
  assert.deepEqual(h.names(), h.entries.slice(0, 20).map(entry => entry.Item.Name));
  // The button stands in the middle of the screen: half of it is free for what is new.
  h.window.HTMLElement.prototype.getBoundingClientRect = function () { return { top: this.classList.contains('je-activity-more') ? 444 : 0, bottom: 0, left: 0, width: 0, height: 0 }; };
  const before = [...h.rows()];
  h.more().click();
  const pressed = h.rows().length;
  assert.ok(pressed >= 24 && pressed <= 26, `${pressed - 20} rows were made for 400 px`);
  assert.deepEqual([...h.rows()].slice(0, 20), before);
  assert.equal(h.document.activeElement, before.at(-1).nextSibling, 'what is new begins with the focus on it');
  h.all();
  assert.deepEqual(h.names(), h.entries.slice(0, 40).map(entry => entry.Item.Name));
  assert.equal(h.host.querySelectorAll('.je-activity-more').length, 1);
  // Pressed with a keyboard while it is below the screen.
  h.window.HTMLElement.prototype.getBoundingClientRect = () => ({ top: 2000, bottom: 2044, left: 0, width: 0, height: 44 });
  const last = [...h.rows()].at(-1);
  h.more().click();
  assert.equal(h.document.activeElement, last.nextSibling);
  assert.notEqual(h.document.activeElement.getAttribute('aria-hidden'), 'true', 'not the space of the rows to come');
  h.all();
  assert.deepEqual(h.names(), h.entries.map(entry => entry.Item.Name));
});
test('Activity: a refresh leaves the rows that are there and still draws the others on the way down', async t => {
  const h = await onPhone(t, 30), rows = [...h.rows()], changes = changesIn(h, h.host.querySelector('.je-activity-section-body'));
  await h.page.renderForCustomTab(h.host, true); await settle();
  assert.equal(changes.length, 0, 'an unchanged feed is not touched, however much of it is made');
  h.serve([play('new', { Timestamp: Date.now() }), ...h.entries]);
  await h.page.renderForCustomTab(h.host, true); await settle();
  assert.deepEqual([...h.rows()].filter(row => rows.includes(row)), rows);
  h.all();
  assert.deepEqual(h.names(), ['new', ...h.entries.slice(0, 19).map(entry => entry.Item.Name)]);
  // Show more stands there and has the focus: with an entry more before it, and with one less, so that another moves up.
  const button = h.more(); button.focus();
  for (const next of [[play('newer', { Timestamp: Date.now() }), ...h.entries], h.entries.slice(3)]) {
    h.serve(next); await h.page.renderForCustomTab(h.host, true); await settle();
    assert.deepEqual([h.more() === button, h.document.activeElement === button], [true, true], 'the button stays and keeps the focus');
    assert.deepEqual(h.names(), next.slice(0, 20).map(entry => entry.Item.Name));
  }
  // Somebody else has signed in: nothing of this is drawn any more.
  h.serve(h.entries); await h.page.renderForCustomTab(h.host, false);
  const body = h.host.querySelector('.je-activity-section-body'), made = body.querySelectorAll('.je-activity-row').length;
  h.changeUser(); h.view.scroll();
  assert.equal(body.querySelectorAll('.je-activity-row').length, made);
  assert.equal(h.host.querySelector('.je-activity-row'), null);
});
test('Activity: back from one person to all, only the rows of the screen are made at once', async t => {
  const h = await onPhone(t, 0), choose = user => { const users = h.host.querySelector('.je-activity-filter'); users.value = user; users.dispatchEvent(new h.window.Event('change')); };
  const all = Array.from({ length: 45 }, (_, day) => play(`t${day}`, { Timestamp: Date.now() - day * 86_400_000, UserId: `u${day % 5}`, UserName: `Pat ${day % 5}` }));
  h.serve(all); await h.page.renderForCustomTab(h.host, true); await settle();
  choose('u0'); h.all();
  assert.deepEqual(h.names(), all.filter(entry => entry.UserId === 'u0').map(entry => entry.Item.Name));
  const kept = h.rows()[0];
  choose('');
  assert.ok(h.rows().length >= 7 && h.rows().length <= 10, `${h.rows().length} rows were made for a screen of 844 px`);
  assert.equal(h.rows()[0], kept, 'what is made already is used again');
  h.all();
  assert.deepEqual(h.names(), all.slice(0, 20).map(entry => entry.Item.Name));
});
test('Activity: after a journey with the app left open, the first day of a month carries the name of its month', async t => {
  const home = process.env.TZ;
  t.after(() => { if (home === undefined) delete process.env.TZ; else process.env.TZ = home; });
  process.env.TZ = 'Europe/Berlin';
  const h = activity(t, () => ({ items: [play('a', { Timestamp: Date.UTC(2025, 10, 30, 22) })] })), day = () => h.host.querySelector('.je-activity-day').textContent;
  await h.page.renderForCustomTab(h.host, false);
  assert.equal(day(), '30-Nov-2025');
  process.env.TZ = 'Asia/Tokyo';
  await h.page.renderForCustomTab(h.host, true); await settle();
  assert.equal(day(), '01-Dec-2025');
});
test('Activity: the names of the months are looked up once, however many days there are', async t => {
  let made = 0;
  const Format = Intl.DateTimeFormat;
  t.after(() => { Intl.DateTimeFormat = Format; });
  Intl.DateTimeFormat = class extends Format { constructor(...args) { super(...args); made++; } };
  const h = await onPhone(t, 45); h.window.Intl.DateTimeFormat = Intl.DateTimeFormat;
  h.all(); h.more().click(); h.all();
  assert.equal(h.host.querySelectorAll('.je-activity-day').length, 40);
  assert.ok(made <= 1, `${made} date formats were made`);
});
test('Activity: whether reviews are cut off is read for all new ones before one of them is changed', async t => {
  const h = await onPhone(t, 0, {}, { ActivityFeedShowReviewed: true, ShowUserReviews: true }), seen = [];
  Object.defineProperty(h.window.HTMLElement.prototype, 'scrollHeight', { configurable: true, get() { seen.push(h.host.querySelectorAll('.je-activity-toggle').length); return 100; } });
  h.serve(Array.from({ length: 6 }, (_, at) => play(`r${at}`, { ActivityType: 'Reviewed', Content: 'A long text' })));
  await h.page.renderForCustomTab(h.host, true); await advance(100);
  assert.equal(h.host.querySelectorAll('.je-activity-toggle').length, 6);
  assert.deepEqual(seen, [0, 0, 0, 0, 0, 0], 'a change between two readings lays the page out once more');
});
