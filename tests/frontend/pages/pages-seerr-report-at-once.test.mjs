// The report dialog answers with the press: its form stands before Jellyfin's lists are there, issues appear as Seerr gives
// them, and a report, a comment and a closed issue are on screen before Seerr has them, and gone again when it refuses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred, plain } from '../helpers/harness.mjs';
import { manualClock, sessionFixture, strictEscape } from '../helpers/seerr-details.mjs';
import { liveFixture } from '../helpers/live.mjs';

const PAGE = '<div id="itemDetailPage"><div class="detailButtons"></div></div>';
const refusal = Object.assign(new Error('no'), { status: 403 });
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };
const comment = (message, name) => ({ message, createdAt: '2026-01-02T10:00:00Z', user: { displayName: name } });
const issue = (id, extra = {}) => ({ id, issueType: 1, status: 1, canComment: true, createdAt: `2026-01-${String(id).padStart(2, '0')}T10:00:00Z`, comments: [comment(`Issue ${id}`, 'Ann')], ...extra });
const SHOW = { Id: 'series', Type: 'Series' };

/** A Seerr whose writes are answered by hand (`answers`), and a Jellyfin with a series of `seasons` seasons. */
function setup(t, { issues = [issue(7)], pages, seasons = 2, answered = true, mayView = true, live } = {}) {
  const { session, switchUser } = sessionFixture();
  const toasts = [], sent = [], reads = [], asked = [], answers = [];
  const byId = id => issues.find(entry => entry.id === id);
  const write = (what, stored) => { sent.push(what); return new Promise((resolve, reject) => { answers.push({ ok: () => { stored?.(); resolve({ success: true }); }, no: reject }); }); };
  const lists = deferred();
  if (answered) lists.resolve();
  const h = createHarness({ html: PAGE, url: 'http://jellyfin.test/web/index.html#!/details?id=m1', JE: {
    pluginConfig: { JellyseerrEnabled: true, JellyseerrShowReportButton: true, JellyseerrShowIssueIndicator: true }, t: key => key, escapeHtml: strictEscape, session, ...(live && { live }),
    toast: (message, ms, { failed } = {}) => { toasts.push([message, ms, ...(failed ? ['failed'] : [])]); }, icon: () => '', IconName: {}, jellyseerrUI: { addMainStyles() {} },
    core: { ui: { isTvLayout: () => false }, navigation: { onNavigate() {}, onViewPage() {} },
      lifecycle: { register: () => ({ addListener: (target, type, listener) => target.addEventListener(type, listener) }) } },
    helpers: { isAdmin: () => true, getItemCached: async () => ({ Id: 'm1', Type: 'Movie', Name: 'Film', ProviderIds: { Tmdb: '603' } }) },
    jellyseerrAPI: {
      checkUserStatus: async () => ({ active: true, userFound: true, canViewIssues: mayView }),
      fetchIssuesForMedia: async (_id, _type, { skip = 0, filter }) => pages && filter === 'all' ? pages(skip / 50) : { results: issues.filter(entry => filter === 'all' || entry.status === 1) },
      fetchIssueById: async id => { reads.push(id); return structuredClone(byId(id)); },
      replyToIssue: (id, message) => write([id, message], () => { byId(id).comments.push(comment(message, 'Bob in Seerr')); }),
      setIssueStatus: (id, status) => write([id, status], () => { byId(id).status = status === 'open' ? 1 : 2; }),
      reportIssue: (...args) => write(args, () => { issues.push(issue(issues.length + 20, { comments: [comment(args[3], 'Bob in Seerr')] })); })
    }
  }, apiClient: {
    getCurrentUser: async () => ({ Name: 'Bob' }),
    getUrl: (path, query) => `http://jellyfin.test/${path.replace(/^\//, '')}${query ? `?${new URLSearchParams(query)}` : ''}`,
    async ajax({ url }) {
      if (url.includes('/jellyseerr/status')) return { active: true };
      asked.push(new URL(url).searchParams.get('ParentId'));
      await lists.promise;
      if (url.includes('IncludeItemTypes=Season')) return { Items: Array.from({ length: seasons }, (_, index) => ({ Id: `s${index + 1}`, IndexNumber: index + 1 })) };
      return { Items: [1, 2].map(number => ({ IndexNumber: number, Name: `E${number}` })) };
    }
  } });
  t.after(() => h.close());
  const clock = manualClock(h);
  h.window.history.back = () => {};
  h.load('jellyseerr/modal.js');
  h.load('jellyseerr/issue-reporter.js');
  const find = selector => h.document.querySelector(selector);
  return { ...h, R: h.JE.jellyseerrIssueReporter, toasts, sent, reads, asked, lists, switchUser, find,
    open() { h.JE.jellyseerrIssueReporter.showReportModal('603', 'Film', 'movie'); },
    leave() { h.window.dispatchEvent(new h.window.PopStateEvent('popstate')); clock.run(); },
    async server(how) { const answer = answers.shift(); if (how instanceof Error) answer.no(how); else answer.ok(); await settle(); },
    type(text) { const box = find('.jellyseerr-issue-reply textarea'); box.value = text; box.dispatchEvent(new h.window.Event('input', { bubbles: true })); },
    /** (The issues' own Comment buttons look like it.) */
    submit: () => [...h.document.querySelectorAll('.jellyseerr-modal-button-primary')].find(button => !button.matches('[data-comment]')),
    values: () => ['#issue-season', '#issue-episode'].map(id => find(id).value),
    badge: () => find('.jellyseerr-issue-count-badge')?.textContent ?? null,
    said: () => toasts.map(([text]) => text),
    comments: () => [...h.document.querySelectorAll('.jellyseerr-issue-comment-body')].map(body => body.textContent),
    status: () => find('.jellyseerr-issue-card [class*="pill-status-"]').className.split('pill-status-')[1],
    box: () => find('.jellyseerr-issue-reply textarea').value };
}
async function opened(t, options) {
  const h = setup(t, options);
  await h.R.tryAddButton();
  await settle();
  h.open();
  await settle();
  return h;
}

test('the dialog goes with the press, and the title\'s page counts the issue; a refusal takes that back', async t => {
  const h = await opened(t);
  const report = () => { h.find('input[name="issue-type"][value="1"]').checked = true; h.submit().click(); };
  assert.equal(h.badge(), '1');
  report();
  assert.equal(h.document.body.classList.contains('jellyseerr-modal-is-open'), false, 'in the press itself');
  assert.equal(h.badge(), '2');
  assert.match(h.find('.jellyseerr-report-issue-icon').title, /^2 /);
  assert.deepEqual(h.said(), [], 'nothing is said to be reported yet');
  h.expectConsoleError(/Error reporting issue/);
  await h.server(refusal);
  assert.equal(h.badge(), '1');
  assert.deepEqual(h.said(), ['jellyseerr_err_no_issue_permission']);
  h.leave();
  h.open();
  report();
  await h.server('ok');
  assert.equal(h.badge(), '2');
  assert.deepEqual(h.said(), ['jellyseerr_err_no_issue_permission', 'jellyseerr_report_issue_success']);
});

test('on an episode\'s page the form is complete without asking Jellyfin for anything', async t => {
  const h = setup(t, { answered: false });
  h.R.showReportModal('1', 'Show', 'tv', null, { Id: 'e', Type: 'Episode', Name: 'Pilot', IndexNumber: 4, ParentIndexNumber: 3, SeriesId: 'series', ParentId: 's3' });
  assert.deepEqual(h.values(), ['3', '4']);
  assert.match(h.find('#issue-episode').textContent, /4 — Pilot$/);
  h.find('input[name="issue-type"][value="3"]').checked = true;
  h.submit().click();
  assert.deepEqual(plain(h.sent[0].slice(2)), ['3', '', 3, 4]);
  assert.deepEqual(h.asked, []);
});

test('a series of 30 seasons costs one request, and one more for the season that is chosen; the next time both are there at once', async t => {
  const h = setup(t, { seasons: 30 });
  h.R.showReportModal('1', 'Show', 'tv', null, SHOW);
  assert.equal(h.submit().disabled, false, 'the whole series can be reported at once');
  await settle();
  assert.equal(h.find('#issue-season').options.length, 31);
  assert.deepEqual(h.asked, ['series']);
  const choose = number => { h.find('#issue-season').value = number; h.find('#issue-season').dispatchEvent(new h.window.Event('change')); };
  choose('12');
  await settle();
  assert.deepEqual(h.asked, ['series', 's12']);
  assert.equal(h.find('#issue-episode').options.length, 3);
  h.leave();
  h.R.showReportModal('1', 'Show', 'tv', null, SHOW);
  assert.equal(h.find('#issue-season').options.length, 31, 'without waiting');
  choose('12');
  assert.equal(h.find('#issue-episode').options.length, 3);
  h.find('#issue-episode').value = '2';
  await settle();
  assert.deepEqual(h.values(), ['12', '2'], 'reading them again changes nothing that is chosen');
});

test('a report that was refused comes back with its season and episode', async t => {
  const h = setup(t);
  h.expectConsoleError(/Error reporting issue/);
  h.R.showReportModal('1', 'Show', 'tv', null, SHOW);
  await settle();
  h.find('#issue-season').value = '2';
  h.find('#issue-season').dispatchEvent(new h.window.Event('change'));
  await settle();
  h.find('#issue-episode').value = '1';
  h.find('input[name="issue-type"][value="3"]').checked = true;
  h.submit().click();
  await h.server(refusal);
  h.leave();
  h.R.showReportModal('1', 'Show', 'tv', null, SHOW);
  await settle();
  assert.deepEqual(h.values(), ['2', '1']);
});

test('two refused reports are both kept, each for the page it was written on', async t => {
  const h = setup(t), episode = number => ({ Id: `e${number}`, Type: 'Episode', Name: `E${number}`, IndexNumber: number, ParentIndexNumber: 1, SeriesId: 'series', ParentId: 's1' });
  const open = number => h.R.showReportModal('1', 'Show', 'tv', null, episode(number)), text = () => h.find('#issue-message').value;
  const report = message => { h.find('input[name="issue-type"][value="1"]').checked = true; h.find('#issue-message').value = message; h.submit().click(); h.leave(); };
  h.expectConsoleError(/Error reporting issue/);
  open(1); report('no sound'); open(1); report('no picture'); open(2); report('too dark');
  await h.server(refusal); await h.server(refusal); await h.server('ok');
  open(2);
  assert.equal(text(), '', 'this one was taken');
  h.leave(); open(1);
  assert.equal(text(), 'no sound');
  h.submit().click(); h.leave(); await h.server('ok');
  open(1);
  assert.equal(text(), 'no picture');
});

test('a report that Seerr took although nobody could say so is not filled in once more', async t => {
  const issues = [issue(7)], h = await opened(t, { issues }), text = () => h.find('#issue-message').value, type = () => h.find('input[name="issue-type"]:checked')?.value ?? null;
  h.expectConsoleError(/Error reporting issue/);
  const report = async () => { h.find('input[name="issue-type"][value="1"]').checked = true; h.find('#issue-message').value = 'no sound'; h.submit().click(); h.leave(); await h.server(new Error('timeout')); h.open(); await settle(); };
  await report();
  assert.deepEqual([type(), text()], ['1', 'no sound'], 'Seerr does not have it');
  issues.push(issue(8, { comments: [comment('no sound', 'Bob in Seerr')] }));
  await report();
  assert.deepEqual([type(), text()], [null, '']);
  h.leave(); h.open();
  assert.deepEqual([type(), text()], [null, '']);
});

test('issues appear page by page, the later pages are read beside each other, and what is typed meanwhile stays', async t => {
  const later = [1, 2, 3].map(() => deferred()), read = [];
  const h = setup(t, { issues: [issue(7), issue(5), issue(3, { issueType: 2 })], pages: number => {
    read.push(number);
    return number ? later[number - 1].promise : { results: [{ id: 5, issueType: 1 }], hasMore: true, pageInfo: { pages: 4 } };
  } });
  h.open();
  await settle();
  const cards = () => [...h.document.querySelectorAll('.jellyseerr-issue-card')].map(card => card.dataset.issueId);
  assert.deepEqual(cards(), ['5']);
  assert.deepEqual(read, [0, 1, 2, 3]);
  assert.ok(h.find('#jellyseerr-issues-loading'), 'there may be more');
  h.type('half a sen');
  const card = h.find('.jellyseerr-issue-card');
  later[2].resolve({ results: [{ id: 3, issueType: 2 }], hasMore: false });
  later[1].resolve({ results: [], hasMore: true });
  later[0].resolve({ results: [{ id: 7, issueType: 1 }, { id: 5, issueType: 1 }], hasMore: true });
  await settle();
  assert.deepEqual(cards(), ['7', '5', '3'], 'by type, the newest first');
  assert.equal(h.document.querySelectorAll('.jellyseerr-issue-section').length, 2);
  assert.equal(h.document.querySelectorAll('.jellyseerr-issue-card')[1], card);
  assert.equal(card.querySelector('textarea').value, 'half a sen');
  assert.equal(h.find('#jellyseerr-issues-loading'), null);
});

test('a comment is there with the press, and is what Seerr has of it afterwards', async t => {
  const h = await opened(t);
  h.type('try <b>again</b>');
  h.find('[data-comment]').focus();
  h.find('[data-comment]').click();
  assert.deepEqual(h.comments(), ['try <b>again</b>']);
  assert.equal(h.find('.jellyseerr-issue-comment strong').textContent, 'Bob');
  assert.equal(h.box(), '');
  assert.equal(h.document.activeElement, h.find('.jellyseerr-issue-reply textarea'), 'the button has nothing to send any more');
  h.type('and one more');
  h.find('[data-comment]').click();
  assert.deepEqual(h.sent, [[7, 'try <b>again</b>']], 'one after the other');
  h.type('half a sen');
  await h.server('ok');
  await h.server('ok');
  assert.deepEqual(h.comments(), ['try <b>again</b>', 'and one more']);
  assert.deepEqual([...h.document.querySelectorAll('.jellyseerr-issue-comment strong')].map(name => name.textContent), ['Bob in Seerr', 'Bob in Seerr']);
  assert.equal(h.box(), 'half a sen');
});

test('on a phone and on a TV Comment keeps the focus: no keyboard comes up on the screen, and a second press does nothing', async t => {
  for (const [where, detail] of [['TV', 0], ['phone', 1]]) {
    const h = setup(t), press = () => h.find('[data-comment]').dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, detail }));
    h.JE.core.ui.isTvLayout = () => where === 'TV';
    h.window.matchMedia = query => ({ matches: where === 'phone' && query === '(pointer: coarse)' });
    h.load('jellyseerr/ui/ui-styles.js');
    h.JE.jellyseerrUI.addMainStyles();
    h.open();
    await settle();
    h.type('no sound');
    const button = h.find('[data-comment]');
    // (A finger does not give a button the focus in every browser.)
    if (where === 'TV') button.focus(); else h.find('.jellyseerr-issue-reply textarea').focus();
    press();
    assert.deepEqual([h.document.activeElement === button, button.disabled, button.getAttribute('aria-disabled')], [true, false, 'true'], where);
    // It looks as one that cannot be pressed.
    assert.equal(h.window.getComputedStyle(button).opacity, '0.6', where);
    press();
    await h.server('ok');
    assert.deepEqual([h.document.activeElement === button, h.comments(), h.sent, h.status()], [true, ['no sound'], [[7, 'no sound']], 'open'], where);
    h.type('and no picture');
    assert.deepEqual([button.getAttribute('aria-disabled'), h.window.getComputedStyle(button).opacity || '1'], [null, '1']);
    // Once something else has the focus it is switched off as ever.
    h.find('[data-status]').focus();
    h.type('');
    assert.deepEqual([button.disabled, button.getAttribute('aria-disabled')], [true, null], where);
  }
});

for (const [where, typed, others] of [['TV', ['d', 'H', 'é', 'д', '¿'], ['4']], ['tablet', ['d', '4', '"', '¿'], []]]) test(`what is typed on Comment goes into the box and is no shortcut: a ${where} may have a real keyboard`, async t => {
  const h = setup(t);
  h.JE.core.ui.isTvLayout = () => where === 'TV';
  h.window.matchMedia = query => ({ matches: where === 'tablet' && query === '(pointer: coarse)' });
  h.open();
  await settle();
  const button = h.find('[data-comment]'), box = h.find('.jellyseerr-issue-reply textarea');
  h.type('no sound');
  const focusAfter = (key, more) => { button.focus(); button.dispatchEvent(new h.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })); return h.document.activeElement; };
  const buttons = [...h.document.querySelectorAll('.jellyseerr-season-modal button')];
  // (Among them Cancel and Report.)
  assert.ok(buttons.length > 3 && buttons.includes(h.submit()));
  for (const each of buttons) assert.ok(each.closest('[data-je-own-keys]'), `the shortcuts of features/chrome/events.ts leave it alone: ${each.outerHTML}`);
  for (const key of typed) assert.equal(focusAfter(key), box, key);
  // The keys of a remote bring no keyboard up on the screen, and Ctrl+C stays what it is.
  for (const key of ['Enter', 'ArrowDown', ' ', 'GoBack', ...others]) assert.equal(focusAfter(key), button, key);
  assert.equal(focusAfter('c', { ctrlKey: true }), button);
  const status = h.find('[data-status]');
  status.focus();
  status.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'd', bubbles: true }));
  assert.equal(h.document.activeElement, status);
});

test('after Comment on a tablet or a TV, a sign typed with AltGr moves focus into the box while real shortcuts stay put', async t => {
  for (const where of ['tablet', 'TV']) {
    const h = setup(t);
    h.JE.core.ui.isTvLayout = () => where === 'TV';
    h.window.matchMedia = query => ({ matches: where === 'tablet' && query === '(pointer: coarse)' });
    h.open();
    await settle();
    const button = h.find('[data-comment]'), box = h.find('.jellyseerr-issue-reply textarea');
    h.type('first');
    button.click();
    assert.equal(h.document.activeElement, button, `${where}: Comment keeps focus after sending`);
    const press = (key, more) => {
      button.dispatchEvent(new h.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }));
      return h.document.activeElement;
    };
    assert.equal(press('@', { ctrlKey: true, altKey: true, modifierAltGraph: true }), box, `${where}: Ctrl+Alt+AltGraph @`);
    for (const [label, key, more] of [
      ['Alt+AltGraph €', '€', { altKey: true, modifierAltGraph: true }],
      ['AltGraph {', '{', { modifierAltGraph: true }],
    ]) {
      button.focus();
      assert.equal(press(key, more), box, `${where}: ${label}`);
    }
    for (const [label, key, more] of [
      ['Ctrl+Alt without AltGraph', 'c', { ctrlKey: true, altKey: true }],
      ['Alt without AltGraph', 'd', { altKey: true }],
      ['Meta with AltGraph', '@', { ctrlKey: true, altKey: true, metaKey: true, modifierAltGraph: true }],
      ['Space with AltGraph', ' ', { altKey: true, modifierAltGraph: true }],
    ]) {
      button.focus();
      assert.equal(press(key, more), button, `${where}: ${label}`);
    }
    await h.server('ok');
  }
});

test('at a computer one goes on writing after Comment, with the mouse too', async t => {
  const h = await opened(t);
  h.type('no sound');
  // (Safari gives a button that is clicked no focus.)
  h.find('[data-comment]').dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, detail: 1 }));
  assert.equal(h.document.activeElement, h.find('.jellyseerr-issue-reply textarea'));
  assert.equal(h.find('[data-comment]').disabled, true);
});

test('a comment that is refused goes, and its text is in the box again, before what was typed since', async t => {
  const h = await opened(t);
  h.expectConsoleError(/Failed to update issue/);
  h.type('first');
  h.find('[data-comment]').click();
  h.type('second');
  await h.server(refusal);
  assert.deepEqual(h.comments(), []);
  assert.equal(h.box(), 'first\n\nsecond');
  assert.equal(h.find('[data-comment]').disabled, false);
  assert.deepEqual(h.toasts, [['jellyseerr_issue_update_error', 6000, 'failed']]);
});

test('the text of a comment refused after the dialog was closed is there the next time', async t => {
  const h = await opened(t);
  h.expectConsoleError(/Failed to update issue/);
  h.type('first');
  h.find('[data-comment]').click();
  h.leave();
  h.open();
  await settle();
  assert.deepEqual(h.comments(), ['first'], 'still on its way');
  h.leave();
  await h.server(refusal);
  h.open();
  await settle();
  assert.deepEqual(h.comments(), []);
  assert.equal(h.box(), 'first');
});

test('an issue is closed with the press, on the same button, without a read; a refusal opens it again', async t => {
  const h = await opened(t), button = h.find('[data-status]'), reads = h.reads.length;
  button.focus();
  button.click();
  assert.equal(h.status(), 'resolved');
  assert.equal(h.badge(), null, 'the title has no open issue any more');
  assert.equal(h.document.activeElement, button);
  assert.equal(button.textContent.includes('jellyseerr_issue_reopen'), true);
  h.expectConsoleError(/Failed to update issue/);
  await h.server(refusal);
  assert.equal(h.status(), 'open');
  assert.equal(h.badge(), '1');
  assert.equal(button.dataset.status, 'resolved');
  button.click();
  await h.server('ok');
  assert.equal(h.status(), 'resolved');
  assert.equal(h.reads.length, reads);
});

test('of quick presses on Close and Reopen the first and the last are sent; a double click and a held key count once', async t => {
  const h = await opened(t), button = h.find('[data-status]');
  const click = detail => button.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, detail }));
  click(1); click(2);
  assert.equal(h.status(), 'resolved');
  const held = new h.window.KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
  button.dispatchEvent(held);
  assert.equal(held.defaultPrevented, true);
  click(1); click(1); click(1);
  assert.equal(h.status(), 'open');
  await h.server('ok');
  await h.server('ok');
  assert.deepEqual(h.sent, [[7, 'resolved'], [7, 'open']]);
  assert.equal(h.status(), 'open');
});

test('Close with Comment: a comment that is refused is never followed by the close, and it is said once', async t => {
  const h = await opened(t);
  h.expectConsoleError(/Failed to update issue/);
  h.type('fixed');
  h.find('[data-status]').click();
  assert.deepEqual([h.comments(), h.status()], [['fixed'], 'resolved']);
  await h.server(refusal);
  assert.deepEqual([h.comments(), h.status(), h.box()], [[], 'open', 'fixed']);
  assert.deepEqual(h.sent, [[7, 'fixed']]);
  assert.deepEqual(h.said(), ['jellyseerr_issue_update_error']);
});

test('Close with Comment: when only the close is refused the comment stays; one read follows both', async t => {
  const h = await opened(t), reads = h.reads.length;
  h.expectConsoleError(/Failed to update issue/);
  h.type('fixed');
  h.find('[data-status]').click();
  await h.server('ok');
  assert.equal(h.reads.length, reads);
  await h.server(refusal);
  assert.deepEqual([h.comments(), h.status(), h.box()], [['fixed'], 'open', '']);
  assert.equal(h.reads.length, reads + 1);
});

const seerrChanged = () => Object.assign(new Error('HTTP 409'), { status: 409, responseJSON: { code: 'seerr_changed', message: 'Seerr has changed.', requestOutcome: 'not_sent' } });
/** The dialog over a database whose issue 7 is about this title; another database with an issue 7 of its own takes over. */
async function exchanged(t, extra = {}) {
  const former = [issue(7, { seerrDatabase: 'former', ...extra }), issue(8, { seerrDatabase: 'former' })], backup = [...former], h = await opened(t, { issues: former }), marks = [];
  const { replyToIssue, setIssueStatus } = h.JE.jellyseerrAPI;
  h.JE.jellyseerrAPI.replyToIssue = (id, message, mark) => { marks.push(mark); return replyToIssue(id, message); };
  h.JE.jellyseerrAPI.setIssueStatus = (id, status, mark) => { marks.push(mark); return setIssueStatus(id, status); };
  const cards = () => [...h.document.querySelectorAll('.jellyseerr-issue-card')];
  return { ...h, marks, cards, card: text => cards().find(one => one.querySelector('.jellyseerr-issue-message').textContent === text),
    exchange() { former.splice(0, 2, issue(7, { seerrDatabase: 'present', comments: [comment('No picture', 'Eve'), comment('Which episode?', 'Dan')] })); },
    back() { former.splice(0, 1, ...backup); } };
}

/** Sends a comment for issue 7 and closes the dialog. */
function commentAndLeave(h) {
  const box = h.card('Issue 7').querySelector('textarea');
  box.value = 'try again';
  box.dispatchEvent(new h.window.Event('input', { bubbles: true }));
  h.card('Issue 7').querySelector('[data-comment]').click();
  h.leave();
}

test('Seerr has changed: a comment is not sent, that is said, and what was typed is not put under the new issue of that number', async t => {
  const h = await exchanged(t);
  h.expectConsoleError(/Failed to update issue/);
  h.exchange();
  h.card('Issue 7').querySelector('textarea').value = 'try again';
  h.card('Issue 7').querySelector('textarea').dispatchEvent(new h.window.Event('input', { bubbles: true }));
  h.card('Issue 7').querySelector('[data-comment]').click();
  await h.server(seerrChanged());
  assert.deepEqual(h.said(), ['seerr_changed']);
  assert.deepEqual(h.cards().map(card => [card.querySelector('.jellyseerr-issue-message').textContent, card.querySelector('textarea').value]).sort(),
    [['Issue 7', 'try again'], ['No picture', '']], 'the list is read again; only the card with the text is left of the former one');
  // The text can still be copied; sent again, it is refused again.
  h.card('Issue 7').querySelector('[data-comment]').click();
  await h.server(seerrChanged());
  h.card('No picture').querySelector('[data-status]').click();
  await h.server('ok');
  assert.deepEqual(h.marks, ['former', 'former', 'present']);
  assert.equal(h.card('Issue 7').querySelectorAll('.pill-status-open').length, 1, 'the other issue 7 was closed');

  h.leave(); h.open(); await settle();
  assert.deepEqual(h.cards().map(card => card.querySelector('textarea').value), ['']);
});

test('Seerr has changed: the text of a comment refused after the dialog was closed is there the next time, on the card it was written on', async t => {
  const h = await exchanged(t);
  h.expectConsoleError(/Failed to update issue/);
  const box = h.card('Issue 7').querySelector('textarea');
  box.value = 'try again';
  box.dispatchEvent(new h.window.Event('input', { bubbles: true }));
  h.card('Issue 7').querySelector('[data-comment]').click();
  h.leave();
  h.exchange();
  await h.server(seerrChanged());
  assert.deepEqual(h.said(), ['seerr_changed']);
  const texts = () => h.cards().map(card => [card.querySelector('.jellyseerr-issue-message').textContent, card.querySelector('textarea').value]);
  h.open(); await settle();
  assert.deepEqual(texts(), [['Issue 7', 'try again'], ['No picture', '']]);
  assert.deepEqual(h.comments(), ['Which episode?'], 'it is not shown as sent');
  // As when it is refused in an open dialog: it can be copied, and the next dialog has the present issues only.
  h.leave(); h.open(); await settle();
  assert.deepEqual(texts(), [['No picture', '']]);
});

test('Seerr has changed: the card with the text of a refused comment has its pictures too', async t => {
  const h = await exchanged(t, { createdBy: { displayName: 'Ann', avatar: '/avatar/1' } });
  h.expectConsoleError(/Failed to update issue/);
  h.JE.helpers.hydrateAvatarImages = root => { for (const picture of root.querySelectorAll('img[data-avatar-src]')) picture.style.display = ''; };
  commentAndLeave(h);
  h.exchange();
  await h.server(seerrChanged());
  h.open(); await settle();
  assert.equal(h.card('Issue 7').querySelector('.jellyseerr-issue-summary img').style.display, '');
});

test('Seerr has changed: the text of a comment refused while the title\'s next dialog is open is shown in that one', async t => {
  const h = await exchanged(t);
  h.expectConsoleError(/Failed to update issue/);
  commentAndLeave(h);
  h.exchange();
  h.open(); await settle();
  const texts = () => h.cards().map(card => [card.querySelector('.jellyseerr-issue-message').textContent, card.querySelector('textarea').value]);
  assert.deepEqual(texts(), [['No picture', '']]);
  await h.server(seerrChanged());
  assert.deepEqual(texts(), [['Issue 7', 'try again'], ['No picture', '']]);
  h.leave(); h.open(); await settle();
  assert.deepEqual(texts(), [['No picture', '']], 'and only there');
});

test('Seerr has changed and changed back: the issue with the text of a refused comment is there once', async t => {
  const h = await exchanged(t);
  h.expectConsoleError(/Failed to update issue/);
  const box = h.card('Issue 7').querySelector('textarea');
  box.value = 'try again';
  box.dispatchEvent(new h.window.Event('input', { bubbles: true }));
  h.card('Issue 7').querySelector('[data-comment]').click();
  h.leave();
  h.exchange();
  await h.server(seerrChanged());
  h.back();
  h.open(); await settle();
  assert.deepEqual(h.cards().map(card => [card.querySelector('.jellyseerr-issue-message').textContent, card.querySelector('textarea').value]).sort(),
    [['Issue 7', 'try again'], ['Issue 8', '']]);
});

test('Seerr has changed: an issue is not closed, that is said once, and the dialog shows the present issues', async t => {
  const h = await exchanged(t);
  h.expectConsoleError(/Failed to update issue/);
  h.exchange();
  h.card('Issue 8').querySelector('[data-status]').click();
  await h.server(seerrChanged());
  assert.deepEqual(h.said(), ['seerr_changed']);
  assert.deepEqual(h.cards().map(card => card.querySelector('.jellyseerr-issue-message').textContent), ['No picture']);
  assert.equal(h.status(), 'open');
});

test('Seerr has changed: an issue that is read again is not drawn over another one with its number', async t => {
  const h = await exchanged(t);
  h.card('Issue 7').querySelector('textarea').value = 'thanks';
  h.card('Issue 7').querySelector('[data-comment]').disabled = false;
  h.card('Issue 7').querySelector('[data-comment]').click();
  h.exchange();
  await h.server('ok');
  assert.deepEqual([...h.card('Issue 7').querySelectorAll('.jellyseerr-issue-comment-body')].map(body => body.textContent), ['thanks']);
});

test('Seerr has changed: a report is not sent, that is said, and it is filled in when the dialog is opened again', async t => {
  const h = setup(t);
  h.expectConsoleError(/Error reporting issue/);
  h.open(); await settle();
  h.find('input[name="issue-type"][value="3"]').checked = true;
  h.find('#issue-message').value = 'No subtitles';
  h.submit().click();
  await h.server(seerrChanged());
  assert.deepEqual(h.said(), ['seerr_changed']);
  h.leave(); h.open(); await settle();
  assert.equal(h.find('#issue-message').value, 'No subtitles');
});

test('when nobody knows whether a change went through, that is said and the issue shows what Seerr has', async t => {
  const h = await opened(t);
  h.expectConsoleError(/Failed to update issue/);
  const answer = h.server;
  h.find('[data-status]').click();
  const stored = await h.JE.jellyseerrAPI.fetchIssueById(7);
  h.JE.jellyseerrAPI.fetchIssueById = async () => ({ ...stored, status: 2 });
  await answer(new Error('timeout'));
  assert.deepEqual(h.said(), ['requests_action_outcome_unknown']);
  assert.equal(h.status(), 'resolved', 'it had gone through');
});

test('a comment that Seerr took although nobody could say so is not left in the box to be sent once more', async t => {
  const mine = issue(7), h = await opened(t, { issues: [mine] });
  h.expectConsoleError(/Failed to update issue/);
  const send = async (text, taken) => {
    h.type(text);
    h.find('[data-comment]').click();
    h.type('and more');
    if (taken) mine.comments.push(comment(text, 'Bob in Seerr'));
    await h.server(new Error('timeout'));
  };
  await send('first', true);
  assert.deepEqual([h.comments(), h.box()], [['first'], 'and more']);
  await send('first', false);
  assert.deepEqual([h.comments(), h.box()], [['first'], 'first\n\nand more'], 'the one that is there is the former one');
  h.type('second');
  h.find('[data-comment]').click();
  h.leave();
  mine.comments.push(comment('second', 'Bob in Seerr'));
  await h.server(new Error('timeout'));
  h.open();
  await settle();
  assert.deepEqual([h.comments(), h.box()], [['first', 'second'], ''], 'also when the dialog was closed meanwhile');
});

test('of two comments that got no answer only what Seerr does not have stays in the box', async t => {
  const both = 'second\n\nfirst', twice = 'first\n\nfirst';
  for (const [all, taken, box] of [[both, ['first'], 'second'], [both, ['second'], 'first'], [both, ['first', 'second'], ''], [both, [], both],
    [twice, ['first'], 'first'], [twice, ['first', 'first'], '']]) {
    const mine = issue(7), h = await opened(t, { issues: [mine] });
    h.expectConsoleError(/Failed to update issue/);
    const read = h.JE.jellyseerrAPI.fetchIssueById;
    h.JE.jellyseerrAPI.fetchIssueById = async () => null; // (It hangs, and so does what is read of it.)
    for (const text of all.split('\n\n').reverse()) { h.type(text); h.find('[data-comment]').click(); }
    await h.server(new Error('timeout'));
    await h.server(new Error('timeout'));
    assert.equal(h.box(), all);
    h.JE.jellyseerrAPI.fetchIssueById = read;
    mine.comments.push(...taken.map(text => comment(text, 'Bob in Seerr')));
    h.leave();
    h.open();
    await settle();
    assert.deepEqual([h.comments(), h.box()], [taken, box]);
  }
});

test('when nobody knows whether a report was made, the title\'s page counts what Seerr has', async t => {
  const issues = [issue(7)], h = await opened(t, { issues });
  h.expectConsoleError(/Error reporting issue/);
  const report = async () => { h.find('input[name="issue-type"][value="1"]').checked = true; h.submit().click(); await h.server(new Error('timeout')); };
  await report();
  assert.equal(h.badge(), '1');
  h.leave();
  h.open();
  issues.push(issue(8));
  await report();
  assert.equal(h.badge(), '2', 'it had gone through');
  assert.deepEqual(h.said(), ['requests_action_outcome_unknown', 'requests_action_outcome_unknown']);
});

test('the number of open issues follows an issue that was closed although nobody could say so', async t => {
  const mine = issue(7), h = await opened(t, { issues: [mine, issue(8)] });
  h.expectConsoleError(/Failed to update issue/);
  h.find('[data-status]').click();
  assert.equal(h.badge(), '1');
  mine.status = 2;
  await h.server(new Error('timeout'));
  assert.equal(h.badge(), '1');
});

test('a page of the title opened while a report is on its way counts it too, and not when it is refused', async t => {
  const h = await opened(t);
  const report = () => { h.find('input[name="issue-type"][value="1"]').checked = true; h.submit().click(); };
  const another = async () => { h.find('.jellyseerr-report-issue-icon').remove(); await h.R.tryAddButton(); await settle(); };
  h.expectConsoleError(/Error reporting issue/);
  report();
  await another();
  assert.equal(h.badge(), '2');
  await h.server(refusal);
  assert.equal(h.badge(), '1');
  h.leave(); h.open(); report();
  await another();
  await h.server('ok');
  assert.equal(h.badge(), '2');
});

test('somebody who may report and not see issues is shown no number', async t => {
  const h = await opened(t, { mayView: false });
  h.find('input[name="issue-type"][value="1"]').checked = true;
  h.submit().click();
  assert.equal(h.badge(), null);
  await h.server('ok');
  assert.equal(h.badge(), null);
});

test('quick presses on Close and Reopen leave the number that Seerr has', async t => {
  const h = await opened(t), button = h.find('[data-status]');
  button.click(); button.click(); button.click();
  assert.equal(h.badge(), null);
  await h.server('ok');
  assert.equal(h.badge(), null);
  button.click(); button.click(); button.click();
  assert.equal(h.badge(), '1');
  h.expectConsoleError(/Failed to update issue/);
  await h.server(refusal);
  assert.equal(h.badge(), null);
});

test('a slow read of an issue does not take back what was pressed and confirmed meanwhile', async t => {
  const h = await opened(t), read = h.JE.jellyseerrAPI.fetchIssueById, slow = deferred();
  h.type('first');
  h.find('[data-comment]').click();
  let asked = 0;
  h.JE.jellyseerrAPI.fetchIssueById = async id => { const issue = await read(id); if (!asked++) await slow.promise; return issue; };
  await h.server('ok');
  h.find('[data-status]').click();
  await h.server('ok');
  slow.resolve();
  await settle();
  assert.deepEqual([h.status(), h.comments(), asked], ['resolved', ['first'], 2]);
});

test('a comment that is confirmed while the dialog opened again still reads the issue is on its card', async t => {
  const h = await opened(t), read = h.JE.jellyseerrAPI.fetchIssueById, slow = deferred();
  h.type('first');
  h.find('[data-comment]').click();
  h.leave();
  let asked = 0;
  h.JE.jellyseerrAPI.fetchIssueById = async id => { const issue = await read(id); if (!asked++) await slow.promise; return issue; };
  h.open();
  await settle();
  await h.server('ok');
  slow.resolve();
  await settle();
  assert.deepEqual(h.comments(), ['first']);
});

test('another person who signs in finds nothing that was written, and hears of nothing', async t => {
  const h = await opened(t);
  h.type('mine');
  h.find('[data-comment]').click();
  h.switchUser();
  await h.server(refusal);
  assert.deepEqual(h.toasts, []);
  h.open();
  await settle();
  assert.deepEqual([h.comments(), h.box()], [[], '']);
});

const FIRST_SEASON = { Id: 's1', Type: 'Season', IndexNumber: 1, SeriesId: 'series' };
/** A change of Spoiler Guard as the page hears of it: pressed here, or on another device or by the administrator. */
const GUARDS = { here: h => { h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed')); }, elsewhere: (_h, change) => { change({ answers: true }); } };
for (const [where, how] of [['here', 'is slow'], ['here', 'fails'], ['elsewhere', 'is slow'], ['elsewhere', 'fails']])
test(`the report shows no episode name from before Spoiler Guard was switched on ${where}, when Jellyfin ${how}`, async t => {
  const { live, change } = liveFixture(), h = setup(t, { live }), report = () => h.R.showReportModal('1', 'Show', 'tv', null, FIRST_SEASON);
  const episodes = () => h.find('#issue-episode').textContent;
  report();
  await settle();
  assert.match(episodes(), /E1/, 'before');
  h.leave();
  h.window.ApiClient.ajax = how === 'fails' ? async () => { throw new Error('offline'); } : () => new Promise(() => {});
  GUARDS[where](h, change);
  report();
  await settle();
  assert.doesNotMatch(episodes(), /E1/);
});

test('episode names that Jellyfin was asked for before Spoiler Guard was switched on are asked for again', async t => {
  const { live, change } = liveFixture(), h = setup(t, { live }), answers = [];
  h.window.ApiClient.ajax = () => new Promise(resolve => { answers.push(name => resolve({ Items: [{ IndexNumber: 1, Name: name }] })); });
  h.R.showReportModal('1', 'Show', 'tv', null, FIRST_SEASON);
  GUARDS.elsewhere(h, change);
  answers.shift()('The Death of Bob');
  await settle();
  assert.doesNotMatch(h.find('#issue-episode').textContent, /Bob/);
  answers.shift()('Season 1, Episode 1');
  await settle();
  assert.match(h.find('#issue-episode').textContent, /Season 1, Episode 1/);
});

test('the Report button of an episode does not name it any more once Spoiler Guard is switched on, before the page has a new one', async t => {
  const h = setup(t, { answered: false }), page = h.find('.detailButtons');
  const button = h.R.createReportButton(page, '1', 'The Death of Bob', 'tv', null, { Id: 'e', Type: 'Episode', Name: 'The Death of Bob', SeriesName: 'Show', IndexNumber: 4, ParentIndexNumber: 3, SeriesId: 'series' });
  page.append(button);
  const said = () => { button.click(); const dialog = h.find('.jellyseerr-season-modal'), text = dialog.textContent, values = h.values(); h.leave(); return [/Bob/.test(text), /Show/.test(text), values]; };
  assert.deepEqual(said(), [true, false, ['3', '4']], 'before');
  GUARDS.here(h);
  assert.deepEqual(said(), [false, true, ['3', '4']]);
});
