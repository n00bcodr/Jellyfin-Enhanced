// What Seerr puts on Jellyfin's details pages, while an administrator changes its settings or Seerr itself
// (docs/rewrite/live.md): the link to Seerr, the report button with its count of open issues, the rows of similar and
// recommended titles and the button for more seasons.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred, plain } from '../helpers/harness.mjs';
import { liveFixture } from '../helpers/live.mjs';
import { advance } from '../helpers/runtime/clock.mjs';
import { sessionFixture, strictEscape } from '../helpers/seerr-details.mjs';

const page = (id, hidden = '') => `<div id="itemDetailPage" class="${hidden}" data-view="${id}"><div class="nameContainer"><h1>Film</h1></div>
  <div class="detailButtons"><button class="btnMoreCommands"></button></div><div class="itemExternalLinks"><a href="https://www.themoviedb.org/movie/603">TMDB</a></div></div>`;

/** `seerr` is what Seerr answers now; `asked` what it was asked since the last change. */
function details(t, { config = {}, seerr = {}, scripts, start, html = page('m1') }) {
  const { live, change } = liveFixture();
  const { session, switchUser } = sessionFixture();
  const now = { active: true, issues: 0, status: { active: true, userFound: true, canViewIssues: true }, base: 'https://seerr.test', words: {}, ...seerr };
  const asked = [], opened = [], views = new Set(), navigations = new Set(), observers = new Set();
  const listen = (set, fn) => { set.add(fn); return () => set.delete(fn); };
  const h = createHarness({ html, url: 'http://jellyfin.test/web/index.html#!/details?id=m1', JE: {
    live, session, pluginConfig: { JellyseerrEnabled: true, ...config }, t: key => now.words[key] ?? key, escapeHtml: strictEscape, toast() {}, icon: () => '', IconName: {},
    cdn: { selfhst: path => `/cdn/${path}` }, jellyseerrUI: { addMainStyles() {} }, jellyseerrMoreInfo: { open: async (...args) => opened.push(args) },
    helpers: { getItemCached: async id => ({ Id: id, Type: 'Movie', Name: 'Film', ProviderIds: { Tmdb: '603' } }),
      onBodyMutation: (_id, fn) => ({ unsubscribe: listen(observers, fn) }) },
    core: { ui: { isTvLayout: () => false }, navigation: { onNavigate: fn => listen(navigations, fn), onViewPage(fn, options) { if (options?.immediate) fn(); return listen(views, fn); } } },
    jellyseerrAPI: { resolveJellyseerrBaseUrl: () => now.base, checkUserStatus: async () => now.status,
      fetchIssuesForMedia: async (_id, _type, { filter }) => { asked.push(`issues ${filter}`); return { results: Array.from({ length: now.issues }, (_, id) => ({ id: id + 1, issueType: 1 })) }; },
      fetchIssueById: async () => null, reportIssue: async () => ({ id: 1 }) },
  }, apiClient: { ajax: async ({ url }) => {
    if (!url.includes('/jellyseerr/status')) return { Items: [] };
    asked.push('status');
    return { active: await now.active };
  } } });
  t.after(() => h.close());
  h.window.history.back = () => {};
  for (const script of scripts) h.load(`jellyseerr/${script}`);
  start(h.JE);
  return { ...h, now, asked, opened, switchUser, listening: () => views.size + navigations.size + observers.size,
    find: (selector, view = 'm1') => h.document.querySelector(`[data-view="${view}"] ${selector}`),
    async set(values) { Object.assign(h.JE.pluginConfig, values); await this.tell({ config: Object.keys(values) }); },
    async tell(what) { asked.length = 0; change(what); await advance(1000); },
    /** Everything written to the page while `run` goes on that empties or moves its buttons. */
    async added(run) { const seen = []; const watch = new h.window.MutationObserver(all => { for (const one of all) for (const node of one.addedNodes) seen.push(node.className ?? ''); }); watch.observe(h.document.body, { childList: true, subtree: true }); await run(); watch.disconnect(); return seen; } };
}

const link = (t, options = {}) => details(t, { ...options, config: { JellyseerrShowDetailPageLink: true, ...options.config }, scripts: ['seerr-detail-link.js'], start: JE => JE.initializeSeerrDetailLinkScript() });

test('the link to Seerr goes with its setting and with Seerr, leaves nothing behind, and comes back', async t => {
  const h = link(t);
  await advance(1000);
  const row = h.find('.itemExternalLinks').innerHTML;
  assert.ok(h.find('.seerr-link'));
  for (const name of ['JellyseerrShowDetailPageLink', 'JellyseerrEnabled']) {
    await h.set({ [name]: false });
    assert.equal(h.find('.itemExternalLinks').textContent, 'TMDB', 'the space before it is gone too');
    assert.equal(h.document.getElementById('seerr-detail-link-styles'), null);
    assert.equal(h.listening(), 0);
    await h.set({ [name]: true });
    assert.equal(h.find('.itemExternalLinks').innerHTML, row);
  }
});

test('the link is a word or an icon, and leads to More Info or to Seerr\'s address, as the settings of now say', async t => {
  const h = link(t, { config: { JellyseerrUseMoreInfoModal: true } });
  await advance(1000);
  const seen = () => { const a = h.find('.seerr-link'); return [a.previousSibling.nodeValue, a.textContent, !!a.querySelector('img'), a.getAttribute('href')]; };
  assert.deepEqual(seen(), [' ', '', true, '#']);
  await h.set({ JellyseerrShowDetailPageLinkAsText: true });
  assert.deepEqual(seen(), [', ', 'Seerr', false, '#']);
  h.find('.seerr-link').focus();
  await h.set({ JellyseerrUseMoreInfoModal: false });
  assert.deepEqual(seen(), [', ', 'Seerr', false, 'https://seerr.test/movie/603']);
  assert.equal(h.document.activeElement, h.find('.seerr-link'), 'who stood on it still does');
  await h.set({ MetadataIconsEnabled: true });
  assert.deepEqual(seen(), [' ', '', true, 'https://seerr.test/movie/603']);
  h.now.base = 'https://other.test';
  await h.tell({ answers: true });
  assert.equal(seen()[3], 'https://other.test/movie/603');
  h.now.base = '';
  await h.tell({ answers: true });
  assert.equal(h.find('.itemExternalLinks').textContent, 'TMDB', 'nothing to lead to');
  await h.set({ JellyseerrUseMoreInfoModal: true });
  h.find('.seerr-link').click();
  assert.deepEqual(plain(h.opened), [['603', 'movie']]);
  h.now.words = { jellyseerr_card_view_on_jellyseerr: 'Auf Seerr ansehen' };
  await h.tell({ words: true });
  assert.equal(h.find('.seerr-link').title, 'Auf Seerr ansehen');
  assert.equal(h.document.querySelectorAll('.seerr-link').length, 1);
});

const report = (t, options = {}) => details(t, { ...options, config: { JellyseerrShowReportButton: true, ...options.config }, scripts: ['modal.js', 'issue-reporter.js'], start: JE => JE.jellyseerrIssueReporter.initialize() });
const REPORT = '.jellyseerr-report-issue-icon', AWAY = '.jellyseerr-report-unavailable-icon', COUNT = '.jellyseerr-issue-count-badge';

test('the report button goes with its setting and with Seerr, on pages kept in the background too, and comes back', async t => {
  const h = report(t, { html: page('m1') + page('m2', 'hide'), seerr: { issues: 2 }, config: { JellyseerrShowIssueIndicator: true } });
  await advance(1000);
  const buttons = h.find('.detailButtons').innerHTML;
  assert.ok(h.find(`${REPORT} ${COUNT}`));
  for (const name of ['JellyseerrShowReportButton', 'JellyseerrEnabled']) {
    h.find('.detailButtons', 'm2').insertAdjacentHTML('afterbegin', '<button class="jellyseerr-report-issue-icon"></button>');
    await h.set({ [name]: false });
    assert.equal(h.document.querySelectorAll('.detailButtons button').length, 2, 'only Jellyfin\'s own are left');
    assert.equal(h.document.getElementById('je-issue-indicator-style'), null);
    assert.equal(h.listening(), 0);
    assert.deepEqual(h.asked, []);
    await h.set({ [name]: true });
    assert.equal(h.find('.detailButtons').innerHTML, buttons);
  }
});

test('the count of open issues comes and goes with its setting, on the button that is there', async t => {
  const h = report(t, { seerr: { issues: 3 } });
  await advance(1000);
  assert.equal(h.find(COUNT), null);
  await h.set({ JellyseerrShowIssueIndicator: true });
  assert.equal(h.find(COUNT).textContent, '3');
  assert.deepEqual(h.asked, ['issues open'], 'Seerr is not asked again whether it is there');
  h.now.issues = 1;
  const added = await h.added(() => h.tell({ answers: true }));
  assert.equal(h.find(COUNT).textContent, '1');
  assert.deepEqual(added.filter(name => name.includes('detailButton ')).length, 1, 'one button takes the place of the other, count and all');
  await h.set({ JellyseerrShowIssueIndicator: false });
  assert.equal(h.find(COUNT), null);
  assert.equal(h.find(REPORT).title, 'jellyseerr_report_issue_button');
  assert.equal(h.document.getElementById('je-issue-indicator-style'), null);
});

test('issues are not asked for by somebody who may not see them, not even for the report dialog', async t => {
  for (const status of [{ active: true, userFound: true, canViewIssues: false }, { active: true, userFound: false }]) {
    const h = report(t, { config: { JellyseerrShowIssueIndicator: true }, seerr: { issues: 3, status } });
    await advance(1000);
    assert.ok(h.find(REPORT));
    h.JE.jellyseerrIssueReporter.showReportModal('603', 'Film', 'movie');
    await advance(1000);
    assert.equal(h.document.querySelector('.jellyseerr-issues-empty').textContent, 'jellyseerr_err_no_issue_view_permission');
    assert.deepEqual(h.asked, ['status']);
  }
});

test('the button follows a Seerr that goes and comes, and stays while that is not known', async t => {
  const h = report(t);
  await advance(1000);
  const before = h.find(REPORT), answer = deferred();
  h.now.active = answer.promise;
  await h.tell({ answers: true });
  assert.equal(h.find(REPORT), before, 'not known yet');
  answer.resolve(false);
  await advance(1000);
  assert.equal(h.find(REPORT), null);
  assert.ok(h.find(AWAY));
  assert.deepEqual(h.asked, ['status'], 'asked once, however it answers');
  h.now.active = true;
  await h.tell({ answers: true });
  assert.ok(h.find(REPORT));
  assert.equal(h.find(AWAY), null);
});

test('an answer of the former Seerr that comes after that of the new one changes nothing', async t => {
  const h = report(t);
  await advance(1000);
  const former = deferred();
  h.now.active = former.promise;
  await h.tell({ answers: true });
  h.now.active = true;
  await h.tell({ answers: true });
  former.resolve(false);
  await advance(1000);
  assert.ok(h.find(REPORT));
  assert.equal(h.document.querySelectorAll('.detailButtons button').length, 2);
});

test('a page opened while the address was wrong gets its button as soon as the address is right', async t => {
  const h = report(t, { seerr: { active: false } });
  await advance(1000);
  assert.equal(h.find(REPORT), null);
  h.now.active = true;
  await h.tell({ answers: true });
  assert.ok(h.find(REPORT));
});

test('a report being written stays open with its text, and the button follows once it is closed', async t => {
  const h = report(t);
  await advance(1000);
  h.find(REPORT).click();
  const message = h.document.querySelector('#issue-message');
  message.value = 'No sound';
  await h.set({ JellyseerrShowReportButton: false });
  assert.ok(message.isConnected);
  assert.equal(message.value, 'No sound');
  h.window.dispatchEvent(new h.window.PopStateEvent('popstate'));
  await h.tell({ config: ['JellyseerrShowReportButton'] });
  assert.equal(h.find(REPORT), null);
});

test('the button and its words are in the language of now', async t => {
  const h = report(t);
  await advance(1000);
  h.now.words = { jellyseerr_report_issue_button: 'Problem melden' };
  await h.tell({ words: true });
  assert.equal(h.find(REPORT).title, 'Problem melden');
});

test('nothing said about issues to one user is left for the next', async t => {
  const h = report(t, { html: page('m1') + page('m2', 'hide') });
  await advance(1000);
  h.find('.detailButtons', 'm2').insertAdjacentHTML('afterbegin', '<button class="jellyseerr-report-issue-icon has-open-issues"></button>');
  h.switchUser();
  assert.equal(h.document.querySelector(REPORT), null);
});

const view = (id, { hidden = '', name = '<h1 class="itemName">Show</h1>' } = {}) => `<div class="libraryPage ${hidden}" data-view="${id}"><div class="nameContainer">${name}</div><div class="detailPageSecondaryContainer">
  <div id="listChildrenCollapsible"><h2 class="sectionTitle sectionTitle-cards"><span>Seasons</span></h2></div><div id="similarCollapsible"></div></div></div>`;
const title = (id, mediaInfo) => ({ id, mediaType: 'tv', name: `Show ${id}`, ...(mediaInfo && { mediaInfo }) });
const OWNED = { jellyfinMediaId: 'a'.repeat(32), status: 5 }, BLOCKED = { status: 6 };

/** `seerr.similar`, `.recommended`: the titles Seerr names now, or a promise of them; `.left`: whether seasons are left to request. */
function rows(t, { config = {}, seerr = {}, html = view('s1') } = {}) {
  const { live, change } = liveFixture();
  const { session, switchUser } = sessionFixture();
  const now = { active: true, similar: [title(1), title(2, OWNED)], recommended: [title(3), title(4, BLOCKED)], left: true, name: 'Show', words: {}, ...seerr };
  const asked = [], picks = [], listeners = new Set(), hooks = [];
  const listen = fn => { listeners.add(fn); return () => listeners.delete(fn); };
  const list = name => async () => { asked.push(name); return { results: structuredClone(await now[name]) }; };
  const h = createHarness({ html, url: 'http://jellyfin.test/web/index.html#!/details?id=s1', JE: {
    live, session, pluginConfig: { JellyseerrEnabled: true, JellyseerrShowSimilar: true, JellyseerrShowRecommended: true, JellyseerrShowRequestMoreOnSeries: true, ...config },
    t: key => now.words[key] ?? key, seerrStatus: { MEDIA: { BLOCKED: 6 } },
    helpers: { getItemCached: async id => ({ Id: id, Type: 'Series', Name: 'Show', ProviderIds: { Tmdb: '77' } }), onBodyMutation: () => ({ unsubscribe() {} }) },
    core: { lifecycle: { register: () => ({ onTeardown: fn => hooks.push(fn), teardownOn: () => listen(() => { for (const fn of hooks) fn(); }) }) }, navigation: { onNavigate: listen, onViewPage: listen } },
    jellyseerrAPI: { checkUserStatus: async () => ({ active: now.active }), fetchSimilarTvShows: list('similar'), fetchRecommendedTvShows: list('recommended'),
      fetchTvShowDetails: async () => { asked.push('details'); return { id: 77, name: now.name }; } },
    jellyseerrMoreInfo: { checkForUnrequestedSeasons: async () => now.left },
    jellyseerrUI: { releasePosters() {}, showSeasonSelectionModal: (...args) => picks.push(args[2]),
      createJellyseerrCard: item => { const card = h.document.createElement('div'); card.className = 'card'; card.innerHTML = `<div class="cardText-first"><a href="#">${item.name}</a></div>`; return card; } },
  } });
  t.after(() => h.close());
  h.load('jellyseerr/item-details.js');
  const rowsOf = id => [...h.document.querySelectorAll(`[data-view="${id}"] .jellyseerr-details-section`)];
  return { ...h, now, asked, picks, switchUser, listening: () => listeners.size, sections: (id = 's1') => rowsOf(id),
    seen: (id = 's1') => rowsOf(id).map(row => [row.querySelector('h2').textContent, ...[...row.querySelectorAll('.card')].map(card => card.textContent)].join(' ')),
    more: () => h.document.querySelector('.je-series-request-more-btn'),
    async set(values) { Object.assign(h.JE.pluginConfig, values); await this.tell({ config: Object.keys(values) }); },
    async tell(what) { asked.length = 0; change(what); await advance(1000); } };
}
const RECOMMENDED = 'jellyseerr_recommended_title Show 3 Show 4', SIMILAR = 'jellyseerr_similar_title Show 1 Show 2';

test('the rows and the button go with Seerr, on pages kept in the background too, and come back as they were', async t => {
  const h = rows(t, { html: view('s1') + view('old', { hidden: 'hide' }) });
  await advance(1000);
  const before = h.document.body.innerHTML;
  assert.deepEqual(h.seen(), [RECOMMENDED, SIMILAR]);
  assert.ok(h.more());
  h.document.querySelector('[data-view="old"] #similarCollapsible').insertAdjacentHTML('afterend', '<div class="jellyseerr-details-section"></div>');
  await h.set({ JellyseerrEnabled: false });
  assert.deepEqual([h.seen(), h.seen('old')], [[], []]);
  assert.equal(h.document.body.innerHTML.replace(' class="sectionTitle sectionTitle-cards"', ''), (view('s1') + view('old', { hidden: 'hide' })).replace(' class="sectionTitle sectionTitle-cards"', ''));
  assert.equal(h.document.getElementById('je-series-request-more-styles'), null);
  assert.equal(h.listening(), 0);
  assert.deepEqual(h.asked, []);
  await h.set({ JellyseerrEnabled: true });
  assert.equal(h.document.body.innerHTML, before);
});

test('each row and the button follow their own setting, and nothing else moves', async t => {
  const h = rows(t);
  await advance(1000);
  const [recommended, similar] = h.sections(), more = h.more();
  await h.set({ JellyseerrShowSimilar: false });
  assert.deepEqual(h.sections(), [recommended]);
  await h.set({ JellyseerrShowSimilar: true });
  assert.equal(h.sections()[0], recommended, 'the same row, scrolled where it was');
  assert.equal(h.seen()[1], SIMILAR);
  await h.set({ JellyseerrShowRecommended: false });
  assert.deepEqual(h.seen(), [SIMILAR]);
  await h.set({ JellyseerrShowRecommended: true });
  assert.deepEqual(h.seen(), [RECOMMENDED, SIMILAR]);
  assert.equal(h.more(), more);
  assert.equal(h.asked.includes('details'), false, 'the show is not looked up for the rows\' sake');
  assert.notEqual(similar, h.sections()[1]);
  await h.set({ JellyseerrShowRequestMoreOnSeries: false });
  assert.equal(h.more(), null);
  assert.equal(h.document.querySelector('.je-series-request-more-heading'), null);
  assert.deepEqual(h.asked, []);
  await h.set({ JellyseerrShowRequestMoreOnSeries: true });
  assert.ok(h.more());
  assert.deepEqual(h.asked, ['details'], 'nor the rows for the button\'s');
});

test('titles in the library or on the blocklist leave and come back as the administrator says', async t => {
  const h = rows(t);
  await advance(1000);
  const [recommended] = h.sections();
  await h.set({ JellyseerrExcludeLibraryItems: true });
  assert.deepEqual(h.seen(), [RECOMMENDED, 'jellyseerr_similar_title Show 1']);
  assert.equal(h.sections()[0], recommended);
  await h.set({ JellyseerrExcludeBlocklistedItems: true });
  assert.deepEqual(h.seen(), ['jellyseerr_recommended_title Show 3', 'jellyseerr_similar_title Show 1']);
  await h.set({ JellyseerrExcludeLibraryItems: false, JellyseerrExcludeBlocklistedItems: false });
  assert.deepEqual(h.seen(), [RECOMMENDED, SIMILAR]);
});

test('the rows of another Seerr take the place of the former\'s, which stay until then; one that is away leaves none', async t => {
  const h = rows(t);
  await advance(1000);
  const answer = deferred();
  Object.assign(h.now, { similar: answer.promise, name: 'Show, of the new Seerr' });
  await h.tell({ answers: true });
  assert.deepEqual(h.seen(), [RECOMMENDED, SIMILAR]);
  answer.resolve([title(9)]);
  await advance(1000);
  assert.deepEqual(h.seen(), [RECOMMENDED, 'jellyseerr_similar_title Show 9']);
  h.more().click();
  assert.deepEqual(h.picks, ['Show, of the new Seerr']);
  h.now.left = false;
  h.now.similar = [];
  await h.tell({ answers: true });
  assert.equal(h.more(), null);
  assert.deepEqual(h.seen(), [RECOMMENDED]);
  h.now.active = false;
  await h.tell({ answers: true });
  assert.deepEqual(h.seen(), []);
  assert.deepEqual(h.asked, [], 'and is not asked for anything');
});

test('what the former Seerr answers late is not shown', async t => {
  const former = deferred(), h = rows(t, { seerr: { similar: former.promise } });
  await advance(1000);
  assert.deepEqual(h.seen(), []);
  h.now.similar = [title(9)];
  await h.tell({ answers: true });
  former.resolve([title(1)]);
  await advance(1000);
  assert.deepEqual(h.seen(), [RECOMMENDED, 'jellyseerr_similar_title Show 9']);
});

test('rows still waiting for Jellyfin to draw the page are those of the settings of now', async t => {
  const h = rows(t, { html: view('s1', { name: '' }) });
  await advance(1000);
  assert.deepEqual(h.seen(), []);
  await h.set({ JellyseerrShowSimilar: false });
  h.document.querySelector('.nameContainer').innerHTML = '<h1 class="itemName">Show</h1>';
  await advance(10000);
  assert.deepEqual(h.seen(), [RECOMMENDED]);
  assert.equal(h.document.querySelector('.je-seerr-rows-pending'), null);
});

test('the titles of the rows and the button are in the language of now, without asking for the rows again', async t => {
  const h = rows(t);
  await advance(1000);
  const elements = h.sections();
  h.now.words = { jellyseerr_recommended_title: 'Empfohlen', jellyseerr_similar_title: 'Ähnlich', jellyseerr_btn_request_more: 'Mehr anfragen' };
  await h.tell({ words: true });
  assert.deepEqual(h.seen(), ['Empfohlen Show 3 Show 4', 'Ähnlich Show 1 Show 2']);
  assert.deepEqual(h.sections(), elements);
  assert.equal(h.more().title, 'Mehr anfragen');
  assert.equal(h.asked.includes('similar'), false);
});

test('rows and button of one user are not left for the next', async t => {
  const h = rows(t);
  await advance(1000);
  h.switchUser();
  assert.deepEqual(h.seen(), []);
  assert.equal(h.more(), null);
});
