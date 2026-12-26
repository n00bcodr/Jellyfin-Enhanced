// The report dialog's list of existing issues over the real Seerr API and decoder: which answers may be called "no issues",
// and how far the dialog reads on (Seerr lists all issues; the title's are picked out here).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../helpers/harness.mjs';
import { manualClock, sessionFixture, strictEscape } from '../helpers/seerr-details.mjs';

const PAGE = '<div id="itemDetailPage"><div class="detailButtons"></div></div>';
const TAKE = 50;
const issue = (id, tmdbId = 603, extra = {}) => ({ id, issueType: 1, status: 1, message: `Issue ${id}`, media: { tmdbId, mediaType: 'movie' }, ...extra });
const others = (from = 1000) => Array.from({ length: TAKE }, (_, index) => issue(from + index, 9));
const page = (number, pages, results) => ({ pageInfo: { page: number, pages, pageSize: TAKE, results: pages * TAKE }, results });
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(resolve => setImmediate(resolve)); };

/** `list(pageNumber, filter)` answers a list read, `one(id)` an issue's own, `write` a comment. `asked` holds the page numbers read. */
function setup(t, list, config = {}, { one = id => issue(id), write = async () => ({}) } = {}) {
  const { session, switchUser } = sessionFixture();
  const asked = [], cache = new Map();
  const h = createHarness({ html: PAGE, url: 'http://jellyfin.test/web/index.html#!/details?id=m1', JE: {
    pluginConfig: { JellyseerrEnabled: true, JellyseerrShowReportButton: true, ...config }, t: (key, args) => key + (args ? JSON.stringify(args) : ''), escapeHtml: strictEscape, session,
    toast() {}, icon: () => '', IconName: {}, jellyseerrUI: { addMainStyles() {} },
    helpers: { isAdmin: () => false, getItemCached: async () => ({ Id: 'm1', Type: 'Movie', Name: 'Film', ProviderIds: { Tmdb: '603' } }) },
    requestManager: { clearCacheMatching: pattern => { for (const key of cache.keys()) if (key.includes(pattern)) cache.delete(key); } },
    core: { ui: { isTvLayout: () => false }, api: {
      // Keeps answers as the core client does: before anything has looked at them.
      fetch: async (address, options = {}) => {
        const url = new URL(address);
        if (url.pathname.endsWith('/user-status')) return { active: true, userFound: true, canViewIssues: true };
        if (url.pathname.endsWith('/movie/603')) return { id: 603, mediaInfo: { id: 1 } };
        if (cache.has(options.cacheKey)) return cache.get(options.cacheKey);
        const number = Number(url.searchParams.get('skip')) / TAKE + 1, single = /\/issue\/(\d+)$/.exec(url.pathname)?.[1];
        if (!single) asked.push(number);
        const answer = single ? one(Number(single)) : await list(number, url.searchParams.get('filter'));
        if (options.cacheKey) cache.set(options.cacheKey, answer);
        return answer;
      }, plugin: write } }
  }, apiClient: { ajax: async () => ({ active: true }) } });
  t.after(() => h.close());
  h.window.history.back = () => {};
  for (const file of ['seerr-status.js', 'api.js', 'modal.js', 'issue-reporter.js']) h.load(`jellyseerr/${file}`);
  const text = selector => h.document.querySelector(selector)?.textContent.trim();
  return { ...h, asked, switchUser, empty: () => text('.jellyseerr-issues-empty'), more: () => text('.jellyseerr-issues-unchecked'),
    cards: () => [...h.document.querySelectorAll('.jellyseerr-issue-card')].map(card => card.dataset.issueId),
    async open() { h.JE.jellyseerrIssueReporter.showReportModal('603', 'Film', 'movie'); await settle(); } };
}

test('an issue behind a page of other titles is found', async t => {
  const h = setup(t, number => number === 1 ? page(1, 2, others()) : page(2, 2, [issue(5)]));
  await h.open();
  assert.deepEqual(h.asked, [1, 2]);
  assert.deepEqual(h.cards(), ['5']);
  assert.equal(h.more(), undefined);
});

test('no issues is said once every page was read', async t => {
  const h = setup(t, number => page(number, 3, others(number * 1000)));
  await h.open();
  assert.deepEqual(h.asked, [1, 2, 3]);
  assert.equal(h.empty(), 'jellyseerr_no_issues_yet');
});

test('the dialog stops at its limit and says that not all were checked, with and without a match', async t => {
  const none = setup(t, number => page(number, 40, others(number * 1000)));
  await none.open();
  assert.deepEqual(none.asked, [1, 2, 3, 4, 5]);
  assert.equal(none.empty(), undefined);
  assert.equal(none.more(), 'jellyseerr_issues_not_all_checked{"count":250}');

  const some = setup(t, number => page(number, 40, number === 3 ? [issue(5)] : others(number * 1000)));
  await some.open();
  assert.deepEqual(some.cards(), ['5']);
  assert.equal(some.more(), 'jellyseerr_issues_not_all_checked{"count":250}');
});

/** An open dialog over a title whose issues are `stored`, a Seerr that `answers` a write or not, and the title's button. */
async function writing(t, stored) {
  const seerr = { answers: false };
  const h = setup(t, (_number, filter) => page(1, 1, stored.filter(({ status }) => filter === 'all' || status === 1)), { JellyseerrShowIssueIndicator: true }, {
    one: id => structuredClone(stored.find(entry => entry.id === id)),
    write: async () => { if (!seerr.answers) throw new Error('timeout'); return { success: true }; } });
  h.expectConsoleError(/Failed to update issue|Failed to report issue|Error reporting issue/);
  const clock = manualClock(h), find = selector => h.document.querySelector(selector);
  const button = async () => { find('.jellyseerr-report-issue-icon')?.remove(); await h.JE.jellyseerrIssueReporter.tryAddButton(); await settle(); };
  await button();
  await h.open();
  return { ...h, seerr, find,
    async comment(text) {
      const box = find('.jellyseerr-issue-reply textarea');
      box.value = text;
      box.dispatchEvent(new h.window.Event('input', { bubbles: true }));
      find('[data-comment]').click();
      await settle();
    },
    async report(text) {
      find('input[name="issue-type"][value="1"]').checked = true;
      find('#issue-message').value = text;
      [...h.document.querySelectorAll('.jellyseerr-modal-button-primary')].find(button => !button.matches('[data-comment]')).click();
      await settle();
    },
    /** The page of the title and the dialog, both opened once more. */
    async again() { h.window.dispatchEvent(new h.window.PopStateEvent('popstate')); clock.run(); await button(); await h.open(); },
    later(ms) { const real = h.window.Date.now; h.window.Date.now = () => real.call(h.window.Date) + ms; },
    count: () => find('.jellyseerr-issue-count-badge')?.textContent ?? null,
    comments: () => [...h.document.querySelectorAll('.jellyseerr-issue-comment-body')].map(body => body.textContent),
    box: () => find('.jellyseerr-issue-reply textarea').value };
}
const talked = (id, ...messages) => issue(id, 603, { canComment: true, message: messages[0], comments: messages.map(message => ({ message })) });

test('what Seerr says right after a comment that got no answer is not kept: it can be saving it still', async t => {
  const mine = talked(5, 'Issue 5'), h = await writing(t, [mine]);
  await h.comment('no sound');
  assert.deepEqual([h.comments(), h.box()], [[], 'no sound'], 'Seerr does not have it yet');
  await h.again();
  assert.deepEqual([h.comments(), h.box()], [[], 'no sound'], 'nor when it is looked at again');
  mine.comments.push({ message: 'no sound' });
  await h.again();
  assert.deepEqual([h.comments(), h.box()], [['no sound'], '']);
  // Once Seerr must be done with it, what it says is kept as before.
  h.later(5 * 60_000);
  await h.again();
  const { length } = h.asked;
  await h.again();
  assert.equal(h.asked.length, length);
});

test('a report that Seerr makes late is counted on the title\'s page and not filled in once more', async t => {
  const stored = [talked(5, 'Issue 5')], h = await writing(t, stored), text = () => h.find('#issue-message').value;
  await h.report('no sound');
  await h.again();
  assert.deepEqual([h.count(), h.cards(), text()], ['1', ['5'], 'no sound'], 'Seerr does not have it yet');
  stored.push(talked(6, 'no sound'));
  await h.again();
  assert.deepEqual([h.count(), h.cards(), text()], ['2', ['5', '6'], '']);
});

test('after a comment that Seerr answered, and for the next person, what Seerr says is kept', async t => {
  const mine = talked(5, 'Issue 5'), h = await writing(t, [mine]);
  const reads = async () => { await h.again(); const { length } = h.asked; await h.again(); return h.asked.length - length; };
  h.seerr.answers = true;
  await h.comment('no sound');
  assert.equal(await reads(), 0);
  h.seerr.answers = false;
  await h.comment('nor here');
  assert.ok(await reads() > 0);
  h.switchUser('user-b');
  assert.equal(await reads(), 0);
});

test('an issue that slid onto the next page while reading is listed once', async t => {
  const h = setup(t, number => page(number, 2, [issue(5), ...(number === 2 ? [issue(4)] : [])]));
  await h.open();
  assert.deepEqual(h.cards().sort(), ['4', '5']);
});

test('without page numbers a full page is not taken for the whole list, and a short one is', async t => {
  const h = setup(t, number => ({ results: number === 1 ? others() : [issue(5)] }));
  await h.open();
  assert.deepEqual(h.asked, [1, 2]);
  assert.deepEqual(h.cards(), ['5']);
});

test('a later page that fails keeps what was found and says that not all were checked', async t => {
  const h = setup(t, async number => { if (number === 2) throw new Error('offline'); return page(1, 2, [issue(5)]); });
  h.expectConsoleError(/Failed to load existing issues/);
  await h.open();
  assert.deepEqual(h.cards(), ['5']);
  assert.equal(h.more(), 'jellyseerr_issues_not_all_checked{"count":50}');
});

for (const [name, leave] of [
  ['the dialog is closed', h => h.window.dispatchEvent(new h.window.PopStateEvent('popstate'))],
  ['another account signs in', h => h.switchUser()],
  ['the host has another account that nobody noticed', h => { h.window.ApiClient.getCurrentUserId = () => 'user-b'; }]
]) test(`reading on stops when ${name}`, async t => {
  const first = deferred();
  const h = setup(t, () => first.promise);
  await h.open();
  assert.deepEqual(h.asked, [1], 'the first page is out');
  leave(h);
  first.resolve(page(1, 5, [issue(5)]));
  await settle();
  assert.deepEqual(h.asked, [1]);
  assert.deepEqual(h.cards(), []);
});

test('the details page reads one page, and its count says when there may be more', async t => {
  const h = setup(t, number => page(number, 3, [issue(5), issue(6)]), { JellyseerrShowIssueIndicator: true });
  await h.JE.jellyseerrIssueReporter.tryAddButton();
  await settle();
  assert.deepEqual(h.asked, [1]);
  assert.equal(h.document.querySelector('.jellyseerr-issue-count-badge').textContent, '2+');
  assert.match(h.document.querySelector('.jellyseerr-report-issue-icon').title, /^2\+ /);
});

for (const [name, answer] of Object.entries({
  'an empty body': {}, null: null, 'a list that is no list': { results: 'none' }, 'nothing but unreadable issues': { results: [{ id: 'x' }, 7] }
})) test(`${name} is a failed list, and is asked for again next time`, async t => {
  let reply = answer;
  const h = setup(t, () => reply);
  h.expectConsoleError(/Failed to load existing issues/);
  await h.open();
  assert.equal(h.empty(), 'jellyseerr_load_issues_error');
  h.window.dispatchEvent(new h.window.PopStateEvent('popstate'));
  h.document.querySelector('.jellyseerr-season-modal')?.remove();
  reply = page(1, 1, [issue(5)]);
  await h.open();
  assert.deepEqual(h.cards(), ['5']);
});

test('a real empty list is no issues, and one unreadable issue does not hide the others', async t => {
  const none = setup(t, () => page(1, 1, []));
  await none.open();
  assert.equal(none.empty(), 'jellyseerr_no_issues_yet');
  const mixed = setup(t, () => page(1, 1, [{ id: 'x' }, issue(5)]));
  await mixed.open();
  assert.deepEqual(mixed.cards(), ['5']);
});
