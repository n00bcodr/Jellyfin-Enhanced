// What a press on the Leaving Soon page shows before the server has answered, what comes back when it says no, and which
// parts of the page stay as they are. The server's answers are held back by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../../helpers/harness.mjs';
import { advance, settle } from '../../helpers/runtime/clock.mjs';

const DAY = 86_400_000, id = n => String(n).padStart(32, '0');
const film = (n, days = n, more = {}) => ({ id: id(n), name: `Film ${n}`, type: 'Movie', year: 2026, deleteAt: Date.now() + days * DAY, ...more });
const show = (n, days = n) => film(n, days, { name: `Show ${n}`, type: 'Series' });
const request = (n, more = {}) => ({ id: n, title: `Asked ${n}`, mediaType: 'movie', requestedBy: 'sam', status: 'pending', createdAt: '2026-11-16T10:00:00Z', ...more });

/** An administrator's page over `answer`. `hold(path)` keeps that route waiting until the returned function lets it go. */
async function page(t, answer, { open = true } = {}) {
  const calls = [], toasts = [], held = new Map();
  const data = { provider: 'reclaimerr', admin: true, canRequest: true, actions: true, graceDays: 0, source: 'one', requests: [], mine: [], items: [], ...answer };
  const h = createHarness({
    html: '<div id="host"></div>',
    JE: { pluginConfig: { LeavingSoonPageEnabled: true, LeavingSoonProvider: data.provider, MaintainerrActionsAvailable: true }, t: (key, params) => params ? `${key}:${Object.values(params).join('|')}` : key },
    apiClient: {
      getUrl: (path, query) => `http://jellyfin.test/${path}${query ? `?${new URLSearchParams(query)}` : ''}`,
      getCurrentUser: async () => ({ Policy: { IsAdministrator: true } }),
      ajax: async ({ type, url, data: body }) => {
        const asked = new URL(url), path = asked.pathname.replace('/JellyfinEnhanced/', '');
        calls.push({ type, path: path + asked.search, body: body ? JSON.parse(body) : null });
        const answered = path === 'leaving-soon/list' ? structuredClone(typeof data.list === 'function' ? data.list(asked.search) : data)
          : path === 'reclaimerr/overview' && data.overview ? structuredClone(data.overview) : { ok: true };
        const refusal = await held.get(path)?.promise;
        if (refusal) throw refusal;
        return path === 'leaving-soon/list' && !data.list ? structuredClone(data) : answered;
      },
    },
  });
  t.after(() => h.close());
  for (const file of ['enhanced/config.js', 'core/ui-kit.js', 'core/dom-observer.js', 'tags/tag-item-menu.js', 'extras/leavingsoon-page.js']) h.load(file);
  h.JE.toast = message => { toasts.push(message); };
  const host = h.document.getElementById('host'), $ = sel => host.querySelector(sel), $$ = sel => [...host.querySelectorAll(sel)];
  if (open) { h.JE.leavingSoonPage.renderForCustomTab(host); await settle(); }
  return {
    ...h, calls, toasts, data, host, $, $$, page: h.JE.leavingSoonPage,
    names: () => $$('.je-ls-name').map(name => name.textContent),
    lists: () => calls.filter(call => call.path.startsWith('leaving-soon/list')).map(call => call.path.slice('leaving-soon/list'.length)),
    card: name => $$('.je-ls-card').find(card => card.querySelector('.je-ls-name').textContent === name),
    hold(path) { const gate = deferred(); held.set(path, gate); return refusal => { held.delete(path); gate.resolve(refusal); }; },
  };
}
const refused = (error, status = 502) => Object.assign(new Error(`HTTP ${status}`), { status, json: async () => ({ error }) });

test('another filter fills the list only: the pill keeps the focus, and a title that stays keeps its card and picture', async t => {
  const p = await page(t, { items: [film(1), show(2), film(3)], requests: [request(7)] });
  const [first, , third] = p.$$('.je-ls-card'), asked = p.$('.je-ls-reqcard'), pill = p.$('[data-filter="movies"]');
  pill.focus(); pill.click();
  assert.deepEqual(p.names(), ['Film 1', 'Film 3', 'Asked 7']);
  assert.deepEqual([p.$$('.je-ls-card')[0] === first, p.$$('.je-ls-card')[1] === third, p.$('.je-ls-reqcard') === asked], [true, true, true]);
  assert.equal(p.document.activeElement, pill);
  assert.deepEqual(p.$$('.je-ls-pill').map(b => b.getAttribute('aria-pressed')), ['false', 'true', 'false']);
  p.$('[data-filter="shows"]').click();
  assert.deepEqual(p.names(), ['Show 2', 'Asked 7']);
  assert.equal(p.calls.filter(call => call.type === 'GET' && call.path.startsWith('leaving-soon')).length, 1, 'nothing is asked for');
});

test('Refresh turns from the press until the answer is there', async t => {
  const p = await page(t, { items: [film(1)] }), button = p.$('.je-page-refresh'), release = p.hold('leaving-soon/list');
  button.click();
  assert.equal(button.classList.contains('je-page-refresh-spin'), true);
  await advance(5000);
  assert.equal(button.classList.contains('je-page-refresh-spin'), true, 'still waiting');
  release(); await settle(); await advance(800);
  assert.equal(p.$('.je-page-refresh'), button);
  assert.equal(button.classList.contains('je-page-refresh-spin'), false);
});

test('Keep takes the title off the list in the press; a list that was already under way does not bring it back', async t => {
  const p = await page(t, { items: [film(1), film(2), film(3)] });
  const releaseList = p.hold('leaving-soon/list'); p.$('.je-page-refresh').click(); await settle();
  const releaseKeep = p.hold('reclaimerr/unmark');
  const keep = p.card('Film 2').querySelector('.keep'); keep.focus(); keep.click();
  assert.deepEqual(p.names(), ['Film 1', 'Film 3']);
  assert.match(p.$('.je-page-count').textContent, /^2 /);
  assert.equal(p.document.activeElement, p.card('Film 3').querySelector('.keep'), 'the focus is on the title that took its place');
  releaseList(); await settle();
  assert.deepEqual(p.names(), ['Film 1', 'Film 3'], 'the old list does not know of it');
  assert.deepEqual(p.toasts, [], 'nothing is promised before the server has said yes');
  p.data.items.splice(1, 1); releaseKeep(); await settle();
  assert.deepEqual([p.names(), p.toasts, p.lists().length], [['Film 1', 'Film 3'], ['maintainerr_kept'], 3]);
  // The list is right again by itself: marked again elsewhere, the title is back.
  p.data.items.push(film(2, 9)); await advance(600); p.$('.je-page-refresh').click(); await settle();
  assert.deepEqual(p.names(), ['Film 1', 'Film 3', 'Film 2']);
});

test('a refused Keep brings the same card back to its place and says why once', async t => {
  const p = await page(t, { items: [film(1), film(2), film(3)] }), card = p.card('Film 2'), release = p.hold('reclaimerr/unmark');
  card.querySelector('.keep').click();
  release(refused('Reclaimerr is down')); await settle();
  assert.deepEqual(p.names(), ['Film 1', 'Film 2', 'Film 3']);
  assert.equal(p.card('Film 2'), card);
  assert.deepEqual(p.toasts, ['maintainerr_failed:Reclaimerr is down']);
});

/** OK or Enter on what has the focus, as a browser does it: the key first, then a click unless the key was taken. */
const enter = (p, repeat = false) => {
  const el = p.document.activeElement, key = new p.window.KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true });
  if (el.dispatchEvent(key) && el.tagName === 'BUTTON') el.click();
};

test('a double click, two quick taps or a key held down on Keep keep one title, and a press after that the next', async t => {
  const p = await page(t, { items: [film(1), film(2), film(3), film(4)] });
  const click = (x, detail) => p.$('.keep').dispatchEvent(new p.window.MouseEvent('click', { bubbles: true, cancelable: true, detail, clientX: x, clientY: 90 }));
  const kept = () => p.calls.filter(call => call.type === 'POST').map(call => Number(call.body.itemId));
  p.data.items = [film(2), film(3), film(4)];
  click(40, 1); click(41, 2); click(43, 1); await settle();
  assert.deepEqual(kept(), [1]);
  p.data.items = [film(3), film(4)];
  await advance(600); click(41, 1); await settle();
  assert.deepEqual(kept(), [1, 2]);
  await advance(600); p.$('.keep').focus(); enter(p);
  for (let i = 0; i < 40; i++) { await advance(33); enter(p, true); }
  assert.deepEqual(kept(), [1, 2, 3], 'held down');
  p.data.items = []; await advance(600); enter(p); enter(p); await settle();
  assert.deepEqual([kept(), p.document.activeElement.className], [[1, 2, 3, 4], 'je-page-refresh'], 'after the last one the focus is still on the page');
});

test('the space bar, the button of a controller and a tap beside the first one count once too', async t => {
  const p = await page(t, { items: [film(1), film(2), film(3)], requests: [request(7, { itemId: id(7) })] }), opened = [];
  p.window.Emby = { Page: { showItem: item => { opened.push(item); } } };
  const kept = () => p.calls.filter(call => call.path === 'reclaimerr/unmark').length;
  // Both press what has the focus when they are let go, unless a listener took one of the two events (gamepadtokey.js).
  const press = key => {
    const sent = ['keydown', 'keyup'].map(type => p.document.activeElement.dispatchEvent(new p.window.KeyboardEvent(type, { key, bubbles: true, cancelable: true })));
    if (sent.every(Boolean)) p.document.activeElement.click();
  };
  p.data.items = [film(2), film(3)]; p.$('.keep').focus(); press(' '); press(' '); await settle();
  assert.equal(kept(), 1);
  await advance(600); p.data.items = [film(3)];
  for (const x of [40, 62]) p.$('.keep').dispatchEvent(new p.window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: 90 }));
  await settle(); assert.equal(kept(), 2);
  await advance(600); p.card('Asked 7').querySelector('.deny').focus(); press('GamepadA'); press('GamepadA');
  assert.deepEqual(opened, []);
  // Held down in the Xbox app: jellyfin-web presses at every keydown with this number (keyboardNavigation.js).
  await advance(600); p.data.items = [film(4)]; p.$('.je-page-refresh').click(); await settle(); p.$('.keep').focus();
  for (const repeat of [false, true, true]) {
    if (p.document.activeElement.dispatchEvent(new p.window.KeyboardEvent('keydown', { key: 'Unidentified', keyCode: 195, repeat, bubbles: true, cancelable: true }))) p.document.activeElement.click();
    p.data.items = [film(5)]; await advance(600);
  }
  assert.equal(kept(), 3);
});

test('OK held down or pressed twice on Change date opens the days and chooses none', async t => {
  const p = await page(t, { items: [film(1)] }), moved = () => p.calls.some(call => call.type === 'POST');
  p.$('.date').focus(); enter(p); enter(p, true); enter(p); await advance(600); enter(p, true); await settle();
  assert.deepEqual([moved(), p.document.activeElement.classList.contains('je-mt-day')], [false, true]);
  enter(p); await settle();
  assert.equal(moved(), true, 'a press of its own does');
});

for (const [way, button] of [['a day', '.je-mt-day'], ['Apply', '.je-mt-apply'], ['the date', '.je-mt-applydate'], ['Close', '.je-mt-x'], ['a press beside it', '#je-mt-dialog']]) {
  test(`the second half of a press that closes the date window with ${way} reaches no title under it; a press elsewhere counts`, async t => {
    const p = await page(t, { items: [film(1), film(2), film(3)] }), opened = [];
    p.window.Emby = { Page: { showItem: item => { opened.push(item); } } };
    const click = (el, x, detail) => el.dispatchEvent(new p.window.MouseEvent('click', { bubbles: true, cancelable: true, detail, clientX: x, clientY: 300 }));
    const kept = () => p.calls.filter(call => call.path === 'reclaimerr/unmark').length, under = selector => p.card('Film 3').querySelector(selector);
    for (const [x, detail] of [[201, 2], [220, 1]]) {
      click(p.card('Film 1').querySelector('.date'), 20, 1); await advance(1500);
      p.document.querySelector('.je-mt-input').value = '30';
      click(p.document.querySelector(button), 200, 1);
      assert.equal(p.document.querySelector('#je-mt-dialog'), null);
      click(under('.je-ls-name'), x, detail); click(under('.keep'), x, detail); await settle();
      assert.deepEqual([opened, kept()], [[], 0]);
      await advance(1500);
    }
    click(p.card('Film 1').querySelector('.date'), 20, 1); await advance(1500);
    p.document.querySelector('.je-mt-input').value = '30';
    click(p.document.querySelector(button), 200, 1); click(under('.je-ls-name'), 400, 1);
    assert.equal(opened.length, 1);
  });
}

test('a press in the date window does not hold back the one after Escape closed it', async t => {
  const p = await page(t, { items: [film(1), film(3)] }), opened = [];
  p.window.Emby = { Page: { showItem: item => { opened.push(item); } } };
  const click = el => el.dispatchEvent(new p.window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX: 200, clientY: 300 }));
  click(p.card('Film 1').querySelector('.date')); await advance(1500);
  click(p.document.querySelector('.je-mt-input')); await advance(50);
  p.document.dispatchEvent(new p.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(p.document.querySelector('#je-mt-dialog'), null);
  click(p.card('Film 3').querySelector('.je-ls-name'));
  assert.equal(opened.length, 1);
});

test('a key held down on Deny does not open the page of the title', async t => {
  const p = await page(t, { requests: [request(7, { itemId: id(7) }), request(8)] }), opened = [];
  p.window.Emby = { Page: { showItem: item => { opened.push(item); } } };
  p.card('Asked 7').querySelector('.deny').focus(); enter(p); enter(p, true); enter(p); await settle();
  assert.deepEqual([opened, p.calls.filter(call => call.type === 'POST').length], [[], 1]);
});

test('the focus stays in the list of requests: in the form, after Cancel, and on the next request after Deny', async t => {
  const p = await page(t, { items: [film(1)], requests: [request(7), request(8)] }), first = selector => p.card('Asked 7').querySelector(selector);
  const press = selector => { first(selector).focus(); first(selector).click(); };
  press('.approve'); assert.equal(p.document.activeElement, first('select'));
  press('.je-ls-confirm button:not(.danger)'); assert.equal(p.document.activeElement, first('.approve'));
  p.data.requests = [request(8)]; press('.deny'); assert.equal(p.document.activeElement, p.card('Asked 8').querySelector('.deny'), 'nothing of the decided one can have it');
  await advance(600); p.card('Asked 8').querySelector('.deny').click();
  assert.equal(p.document.activeElement, p.$('.je-ls-pill.active'), 'nor of the last one');
  p.data.requests = [request(9)]; await advance(600); p.$('.je-page-refresh').click(); await settle();
  p.card('Asked 9').querySelector('.deny').focus(); p.data.requests = [];
  p.window.dispatchEvent(new p.window.CustomEvent('je-leaving-soon-changed')); await settle();
  assert.equal(p.document.activeElement, p.$('.je-ls-pill.active'), 'nor when it was decided elsewhere');
  p.data.items = []; p.window.dispatchEvent(new p.window.CustomEvent('je-leaving-soon-changed')); await settle();
  assert.equal(p.document.activeElement, p.$('.je-page-refresh'), 'and when the last title went, with the filters');
});

test('the focus stays on a title on hold when the age of a removal beside it changes', async t => {
  const p = await page(t, { overview: { problems: [], held: [{ kind: 'candidate', title: 'Held', state: 'blocked', reasons: [], itemId: id(4) }],
    removed: [{ action: 'deleted', title: 'Gone', at: new Date().toISOString() }] } });
  const held = () => p.$$('.je-ls-row .je-ls-name').find(name => name.textContent === 'Held');
  held().focus(); await advance(2 * 3_600_000); await settle();
  assert.match(p.host.textContent, /requests_hours_ago/);
  assert.equal(p.document.activeElement, held());
});

test('another day is on the card in the press, in its new place, and goes back when it is refused', async t => {
  const p = await page(t, { items: [film(1, 1), film(2, 2), film(3, 20)] }), release = p.hold('reclaimerr/postpone');
  p.card('Film 1').querySelector('.date').click(); await advance(600);
  p.document.querySelector('.je-mt-day').click();
  assert.deepEqual(p.names(), ['Film 2', 'Film 1', 'Film 3']);
  assert.equal(p.card('Film 1').querySelector('.je-ls-chip').textContent, 'leavingsoon_in_days:8');
  release(refused('no')); await settle();
  assert.deepEqual([p.names(), p.card('Film 1').querySelector('.je-ls-chip').textContent], [['Film 1', 'Film 2', 'Film 3'], 'leavingsoon_tomorrow']);
});

test('Change date of a film that goes with both files counts from the first one, and the card keeps the day of the last', async t => {
  const soon = Date.now() + DAY, p = await page(t, { items: [film(1, 20, { movesFrom: soon }), film(2, 5)] }), release = p.hold('reclaimerr/postpone');
  const chips = () => p.$$('.je-ls-chip').map(chip => chip.textContent), counted = [];
  for (const nth of [0, -1]) {
    p.card('Film 1').querySelector('.date').click(); await advance(600);
    counted.push(p.document.querySelector('.je-mt-when').textContent);
    if (nth === 0) p.document.querySelector('.je-mt-day').click();
  }
  const day = days => new Date(soon + days * DAY).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  assert.deepEqual(counted, [day(0), day(7)], 'and the next press from where that one put it');
  assert.deepEqual([p.names(), chips()], [['Film 2', 'Film 1'], ['leavingsoon_in_days:5', 'leavingsoon_in_days:20']], 'in a week the other file is still there');
  release(); await settle();
  assert.equal(p.calls.find(call => call.path === 'reclaimerr/postpone').body.days, 7);
});

test('Deny shows on the card in the press, and the card stays in its place while the others are decided', async t => {
  const p = await page(t, { items: [film(1)], requests: [request(7), request(8), request(9)] });
  const leaving = p.card('Film 1'), next = p.card('Asked 8'), release = p.hold('reclaimerr/requests/7/deny');
  p.card('Asked 7').querySelector('.deny').click();
  const chip = () => p.card('Asked 7').querySelector('.je-ls-chip').textContent;
  assert.deepEqual([chip(), p.card('Asked 7').querySelector('button')], ['leavingsoon_status_denied', null]);
  assert.match(p.$('.je-ls-section h3').textContent, /leavingsoon_requests_title:2$/);
  p.data.requests.shift(); release(); await settle();
  assert.deepEqual(p.names(), ['Film 1', 'Asked 7', 'Asked 8', 'Asked 9'], 'it does not slide away under the pointer');
  assert.deepEqual([p.card('Film 1') === leaving, p.card('Asked 8') === next, p.toasts], [true, true, ['leavingsoon_denied']]);
  await advance(600); p.$('.je-page-refresh').click(); await settle();
  assert.deepEqual(p.names(), ['Film 1', 'Asked 8', 'Asked 9'], 'Refresh shows what is still waiting');
});

test('a refused approval gives the form back with what was typed; a second form stays open meanwhile', async t => {
  const p = await page(t, { requests: [request(7), request(8)] });
  const note = name => p.card(name).querySelector('input[type="text"]');
  for (const name of ['Asked 7', 'Asked 8']) { p.card(name).querySelector('.approve').click(); note(name).value = `about ${name}`; }
  const release = p.hold('reclaimerr/requests/7/approve');
  p.card('Asked 7').querySelector('.danger').click();
  assert.equal(p.card('Asked 7').querySelector('.je-ls-chip').textContent, 'leavingsoon_status_approved');
  assert.equal(note('Asked 8').value, 'about Asked 8');
  release(refused('scope missing')); await settle();
  assert.deepEqual([note('Asked 7').value, note('Asked 8').value, p.toasts], ['about Asked 7', 'about Asked 8', ['maintainerr_failed:scope missing']]);
});

test('requests that cannot be read after a refused approval stay, with every form, and the page says so', async t => {
  let away = false; const rows = [request(7), request(8)];
  const p = await page(t, { list: () => ({ provider: 'reclaimerr', admin: true, source: 'one', items: [], requests: away ? [] : rows, mine: [request(9, { status: 'denied' })], ...(away ? { requestsUnavailable: true, requestsError: 'no answer' } : { graceDays: 3 }) }) });
  const note = name => p.card(name)?.querySelector('input[type="text"]')?.value;
  for (const name of ['Asked 7', 'Asked 8']) { p.card(name).querySelector('.approve').click(); p.card(name).querySelector('input[type="text"]').value = `about ${name}`; }
  const release = p.hold('reclaimerr/requests/7/approve'); away = true;
  p.card('Asked 7').querySelector('.danger').click(); release(refused('no answer')); await settle();
  assert.deepEqual([note('Asked 7'), note('Asked 8')], ['about Asked 7', 'about Asked 8']);
  assert.equal(p.$('.je-ls-notice').textContent, 'leavingsoon_requests_unavailable_reason:no answer');
  away = false; rows.shift(); await advance(600); p.$('.je-page-refresh').click(); await settle();
  assert.deepEqual([p.names(), p.$('.je-ls-notice')], [['Asked 8'], null], 'what can be read again counts');
});

test('an approval whose deletion failed says so as soon as the list does', async t => {
  const p = await page(t, { requests: [request(7)] });
  p.card('Asked 7').querySelector('.approve').click();
  p.data.requests = [request(7, { status: 'approved', executionError: 'disk is read-only' })];
  p.card('Asked 7').querySelector('.danger').click(); await settle();
  assert.equal(p.card('Asked 7').querySelector('.je-ls-chip').textContent, 'leavingsoon_status_failed');
});

test('another Reclaimerr\'s request with the same number is not approved with a form opened for the old one', async t => {
  const p = await page(t, { requests: [request(7)] });
  p.card('Asked 7').querySelector('.approve').click();
  const release = p.hold('reclaimerr/requests/7/approve');
  p.$('.danger').click();
  Object.assign(p.data, { source: 'two', requests: [request(7, { title: 'Something else' })] });
  release(refused('another Reclaimerr', 409)); await settle();
  assert.deepEqual(p.names(), ['Something else']);
  assert.deepEqual([p.$('.je-ls-confirm'), p.$('.approve') !== null], [null, true], 'it asks again before anything is deleted');
});

test('the page opens with the titles before Reclaimerr has answered, and asks for its requests at once', async t => {
  const items = [film(1), film(2)], release = [];
  const p = await page(t, { list: search => ({ provider: 'reclaimerr', admin: true, actions: true, source: 'one', items,
    ...(search ? { older: true, requests: [request(7)] } : { graceDays: 14, requests: [request(7), request(8)] }) }) }, { open: false });
  p.page.renderForCustomTab(p.host);
  const ajax = p.window.ApiClient.ajax;
  p.window.ApiClient.ajax = async options => { if (options.url.endsWith('leaving-soon/list')) await new Promise(resolve => { release.push(resolve); }); return ajax(options); };
  await settle();
  assert.deepEqual([p.names(), release.length], [['Film 1', 'Film 2', 'Asked 7'], 1]);
  const cards = p.$$('.je-ls-card').slice(0, 2);
  p.card('Asked 7').querySelector('.approve').click(); p.$('input[type="text"]').value = 'typed meanwhile';
  assert.equal(p.$('.je-ls-warn').textContent, 'leavingsoon_confirm_grace');
  release[0](); await settle();
  assert.deepEqual(p.lists(), ['?last=true', '']);
  assert.deepEqual([cards.every(card => card.isConnected), p.names().at(-1), p.$('input[type="text"]').value], [true, 'Asked 8', 'typed meanwhile'], 'the current requests are there, and the form is as it was');
  assert.match(p.$('.je-ls-warn').textContent, /^leavingsoon_confirm_on:/, 'it knows the day now');
  p.$('.danger').click(); await settle();
  assert.deepEqual(p.calls.find(call => call.type === 'POST').body, { note: 'typed meanwhile', when: 'default', graceDays: 14, source: 'one' });
});

test('no answer at all to the second question: the page says so and asks again, also with a form open', async t => {
  let down = true;
  const p = await page(t, { list: search => {
    if (!search && down) throw new Error('offline');
    return { provider: 'reclaimerr', admin: true, source: 'one', items: [], ...(search ? { older: true, requests: [request(7)] } : { requests: [request(7), request(8)] }) };
  } });
  assert.deepEqual([p.names(), p.$('.je-ls-notice').textContent], [['Asked 7'], 'leavingsoon_requests_unavailable']);
  p.card('Asked 7').querySelector('.approve').click(); p.$('input[type="text"]').value = 'typed';
  down = false; await advance(6 * 60_000); await settle();
  assert.deepEqual([p.names(), p.$('.je-ls-notice'), p.$('input[type="text"]').value], [['Asked 7', 'Asked 8'], null, 'typed']);
});

test('how long ago somebody asked moves on while the page is open', async t => {
  const p = await page(t, { requests: [request(7, { createdAt: new Date().toISOString() })] });
  const age = () => p.card('Asked 7').querySelector('.je-ls-sub').textContent;
  assert.equal(age(), 'requests_just_now');
  await advance(2 * 3_600_000); await settle();
  assert.equal(age(), 'requests_hours_ago');
});

test('a list read ahead before a Keep was through does not bring the title back', async t => {
  const p = await page(t, { items: [film(1), film(2)] }), release = p.hold('reclaimerr/unmark');
  p.$('.keep').click(); p.page.stopPolling(); p.page.prepare(); await settle();
  release(); await settle();
  p.page.renderForCustomTab(p.host, true); await settle();
  assert.deepEqual(p.names(), ['Film 2']);
});

test('back on the page, requests that are there already do not go away for an older answer', async t => {
  const p = await page(t, { items: [film(1)], requests: [request(7)] }), asked = p.card('Asked 7');
  p.page.stopPolling(); p.page.prepare(); p.page.renderForCustomTab(p.host, true); await settle();
  assert.deepEqual(p.lists(), ['?last=true', ''], 'what is on screen is brought up to date with one question');
  assert.equal(p.card('Asked 7'), asked);
});

test('the window for another day gives the focus back to its button, also when the list was drawn anew meanwhile', async t => {
  const p = await page(t, { items: [film(1), film(2), film(3)] });
  const open = async name => { p.card(name).querySelector('.date').focus(); p.card(name).querySelector('.date').click(); await advance(600); return p.document.querySelector('.je-mt-dialog'); };
  const read = async items => { p.data.items = items; p.window.dispatchEvent(new p.window.CustomEvent('je-leaving-soon-changed')); await settle(); };
  const before = p.card('Film 2'); let dialog = await open('Film 2');
  await read([film(1), film(2, 9), film(3)]);
  assert.equal(before.isConnected, false);
  dialog.querySelector('.je-mt-x').click();
  assert.equal(p.document.activeElement, p.card('Film 2').querySelector('.date'));
  dialog = await open('Film 2'); await read([film(1), film(3)]); dialog.querySelector('.je-mt-x').click();
  assert.equal(p.document.activeElement, p.card('Film 3').querySelector('.date'), 'the title that took its place');
  dialog = await open('Film 3'); await read([]); dialog.querySelector('.je-mt-x').click();
  assert.equal(p.document.activeElement, p.$('.je-page-refresh'), 'nothing is left');
});
