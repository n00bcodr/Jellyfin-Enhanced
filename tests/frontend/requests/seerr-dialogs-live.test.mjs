// The request dialogs and the More Info window while they are open and an administrator changes the settings of Seerr
// (docs/rewrite/live.md): what the viewer typed and chose stays, and with Seerr off nothing of it is left.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deferred } from '../helpers/harness.mjs';
import { liveFixture } from '../helpers/live.mjs';
import { advance, settle } from '../helpers/runtime/clock.mjs';
import { requestDialogs } from '../helpers/seerr-dialogs.mjs';
import { pressEnter } from '../helpers/window-keys.mjs';
import { moreInfoHarness, movie, realRequests, show } from '../helpers/seerr-details.mjs';

const server = (id, name, profiles = [[1, 'HD'], [2, 'Any']], more = {}) => ({ id, name, is4k: false, isDefault: id === 1, activeProfileId: profiles[0][0], activeDirectory: '/a',
  qualityProfiles: profiles.map(([profile, label]) => ({ id: profile, name: label })), rootFolders: [{ id: 1, path: '/a' }, { id: 2, path: '/b' }], tags: [], ...more });
const said = (...servers) => ({ servers, tags: [], users: [], currentUserId: null });

/** A request dialog of a kind, its server options filled in (`api`: more of the Seerr API); `set` changes settings, `tell` says what else is different. */
async function dialog(t, kind, first = said(server(1, 'Main'), server(2, 'Other')), api = {}) {
  const { live, change } = liveFixture();
  const h = requestDialogs(t, { live });
  Object.assign(h.JE.pluginConfig, { JellyseerrEnabled: true });
  h.api.fetchUserQuota = async () => ({ movie: { limit: 5, used: 1, remaining: 4, days: 7 }, tv: { limit: 5, used: 1, remaining: 4, days: 7 } });
  Object.assign(h.api, api);
  const opening = h.open[kind]();
  await settle();
  h.options[0].resolve(first);
  await opening; await advance(200);
  const shown = () => h.dialogs().filter(one => one.getAttribute('aria-hidden') !== 'true');
  const prefix = kind === 'season' ? 'tv' : 'movie';
  return { ...h, shown, field: name => shown()[0].querySelector(`#${prefix}-${name}`),
    choose(name, value) { const select = this.field(name); select.value = value; select.dispatchEvent(new h.window.Event('change', { bubbles: true })); },
    async tell(what) { change(what); await advance(500); },
    async set(values) { Object.assign(h.JE.pluginConfig, values); await this.tell({ config: Object.keys(values) }); } };
}

for (const kind of ['movie', 'season', 'collection']) {
  test(`an open ${kind} dialog keeps what was chosen in it through any change, and goes with Seerr`, async t => {
    const h = await dialog(t, kind);
    const [open] = h.shown();
    h.choose('server', '2'); h.choose('quality', '2'); h.choose('folder', '/b');
    const chosen = () => ['server', 'quality', 'folder'].map(name => h.field(name).value);
    assert.deepEqual(chosen(), ['2', '2', '/b']);
    const box = open.querySelector('input[type="checkbox"]:not(:disabled):not([id*="select-all"])');
    if (box) box.checked = false;
    await h.set({ JellyseerrShowAdvanced: false, JellyseerrSingleSeasonRequestOnly: true, JellyseerrExcludeLibraryItems: true });
    await h.tell({ answers: true, words: true });
    assert.equal(h.options.length, 2, 'the servers are asked for again');
    h.options[1].resolve(said(server(1, 'Main'), server(2, 'Other')));
    await advance(500);
    assert.equal(h.shown()[0], open);
    assert.deepEqual(chosen(), ['2', '2', '/b']);
    if (box) assert.equal(box.checked, false);
    let back = 0;
    h.window.history.back = () => { back++; };
    await h.set({ JellyseerrEnabled: false });
    assert.equal(h.dialogs().length, 0);
    assert.equal(back, 1, 'its history entry goes too');
    assert.equal(h.document.body.classList.contains('jellyseerr-modal-is-open'), false);
    assert.deepEqual(h.toasts, []);
  });
}

test('the servers of another Seerr take the place of the ones listed; a choice stays only where its server is the same', async t => {
  const h = await dialog(t, 'movie');
  const listed = name => [...h.field(name).options].map(option => option.textContent).slice(1);
  h.choose('server', '2'); h.choose('quality', '2');
  await h.tell({ answers: true });
  h.options[1].resolve(said(server(1, 'Main'), server(2, 'Other', [[1, 'HD'], [2, 'Any'], [3, 'UHD']])));
  await advance(500);
  assert.deepEqual(listed('quality'), ['HD', 'Any', 'UHD']);
  assert.deepEqual([h.field('server').value, h.field('quality').value], ['2', '2']);
  await h.tell({ answers: true });
  h.options[2].resolve(said(server(2, 'Elsewhere', [[2, 'Small']], { isDefault: true }), server(5, 'Second', [[9, 'Big']])));
  await advance(500);
  assert.deepEqual(listed('server'), ['Elsewhere', 'Second']);
  assert.deepEqual([h.field('server').value, h.field('quality').value], ['2', '2'], 'its own defaults');
  h.choose('server', '5');
  assert.deepEqual(listed('quality'), ['Big'], 'the servers of before have no say');
  await h.tell({ answers: true });
  h.options[3].reject(new Error('down'));
  await advance(500);
  assert.equal(h.field('server').value, '5');
});

// Somebody who does not read the names is given "Radarr 2" and "#2" by every Seerr; `key` says which server it is.
for (const [what, more, chosen] of [['a choice', {}, ['2', '2', '#2']], ['a server that could not be read', { unread: true, qualityProfiles: [], rootFolders: [] }, ['2', '', '']]]) {
  test(`without the names ${what} stays while the server is the same, whatever else is new, and not into another Seerr`, async t => {
    const lists = (seerr, freeSpace) => said(...[1, 2].map(id => server(id, `Radarr ${id}`, undefined, { key: `${seerr}${id}`, activeDirectory: '#1',
      rootFolders: [{ id: 1, path: '#1', freeSpace }, { id: 2, path: '#2' }], ...(id === 2 ? more : {}) })));
    const h = await dialog(t, 'movie', lists('a', 1));
    h.choose('server', '2');
    if (!more.unread) { h.choose('quality', '2'); h.choose('folder', '#2'); }
    const values = () => ['server', 'quality', 'folder'].map(name => h.field(name).value);
    for (const [seerr, expected] of [['a', chosen], ['b', ['1', '1', '#1']]]) {
      await h.tell({ answers: true });
      h.options.at(-1).resolve(lists(seerr, 2));
      await advance(500);
      assert.deepEqual(values(), expected);
    }
  });
}

// "Request as" while another Seerr is saved (#5152): there every number is somebody else's.
const person = (id, displayName, jellyfinUserId = null) => ({ id, displayName, username: null, jellyfinUserId });
const people = (currentUserId, users, ...servers) => ({ ...said(...(servers.length ? servers : [server(1, 'Main'), server(2, 'Other')])), users, currentUserId });
const ME = 'admin', BOB = 'c799f011-678d-4423-bd7c-07d24c672de8', EVE = '7ef882cd307344279240d0eca8333a9f';
const BEFORE = people(1, [person(1, 'Me', ME), person(2, '<b>Bob</b>', BOB), person(3, 'Eve', EVE), person(4, 'Local')]);
/** The number of nobody but yourself is known as the page asks again: JE reads it anew only later. */
const AFTER = people(null, [person(1, 'Eve', EVE), person(2, 'Me', ME), person(3, 'Bob', BOB.replaceAll('-', '')), person(4, 'Local')]);

/**
 * A dialog with people to choose from; `sent` holds the requests (the number, and by what the server knows the person),
 * `press` is its Request button, `refuse` what Seerr answers instead of taking one.
 */
async function requestAs(t, kind, first = BEFORE, api = {}) {
  const h = await dialog(t, kind, first, api), sent = [];
  h.JE.t = (key, values) => values ? `${key} ${values.name ?? values.title ?? values.success ?? values.count}` : key;
  h.JE.core.api.plugin = async (path, { body }) => {
    const { userId, requestedFor: meant } = body;
    sent.push([path, userId ?? 'myself', ...(meant ? [meant.jellyfinUserId ?? meant.name] : [])]);
    if (h.refuse) throw h.refuse;
    return {};
  };
  return Object.assign(h, { sent, press: async () => { h.shown()[0].querySelector('.jellyseerr-modal-button-primary').click(); await advance(200); },
    pick(name) { [...h.shown()[0].querySelectorAll('.jellyseerr-user-item')].find(item => item.textContent.endsWith(name)).click(); },
    reads: () => { const list = h.field('user'); return [list.options[list.selectedIndex]?.textContent ?? '', h.shown()[0].querySelector('.jellyseerr-user-toggle')?.lastElementChild?.textContent ?? '']; } });
}
const UNKNOWN = { status: 409, responseJSON: { code: 'request_as_unknown', message: 'The person', requestOutcome: 'not_sent' } };

for (const kind of ['movie', 'season', 'collection']) {
  test(`a ${kind} request stays for the same person when another Seerr is saved, and your own stays yours`, async t => {
    for (const [name, ...known] of [['<b>Bob</b>', 3, BOB.replaceAll('-', '')], ['Local', 4, 'Local'], ['Me', 'myself']]) {
      const h = await requestAs(t, kind);
      if (name !== 'Me') h.pick(name);
      h.choose('server', '2'); h.choose('quality', '2');
      await h.tell({ answers: true });
      h.options[1].resolve(AFTER);
      await advance(500);
      const shown = name === '<b>Bob</b>' ? 'Bob' : name;
      assert.deepEqual(h.reads(), [shown, shown]);
      assert.deepEqual([h.field('server').value, h.field('quality').value], ['2', '2'], 'the same server');
      await h.press();
      assert.deepEqual(h.sent, [['/jellyseerr/request', ...known]]);
      assert.equal(h.toasts.some(text => text.includes('request_as')), false);
    }
  });
}

test('your own request names nobody: another Seerr can be there before the page hears of it', async t => {
  const h = await requestAs(t, 'movie');
  assert.deepEqual(h.reads(), ['Me', 'Me']);
  await h.press();
  assert.deepEqual(h.sent, [['/jellyseerr/request', 'myself']]);
});

test('in the people of another Seerr you are who has your account, not who has the number you had', async t => {
  const h = await requestAs(t, 'movie', people(1, [person(1, 'Eve', EVE), person(2, 'Me', ME)]));
  assert.deepEqual(h.reads(), ['Me', 'Me']);
  h.pick('Eve');
  await h.press();
  assert.deepEqual(h.sent, [['/jellyseerr/request', 1, EVE]]);
  const without = await requestAs(t, 'movie', people(1, [person(1, 'Eve', EVE)]));
  assert.deepEqual(without.reads(), ['', '']);
  await without.press();
  assert.deepEqual(without.sent, [['/jellyseerr/request', 'myself']]);
});

test('somebody another Seerr does not know is not requested for: it is yourself again, and the page says so', async t => {
  const without = (...known) => people(null, [person(2, 'Me', ME), ...known]);
  const other = { ...without(), servers: [server(7, 'Else', undefined, { isDefault: true })] };
  for (const [name, text, answer] of [['<b>Bob</b>', '&lt;b&gt;Bob&lt;/b&gt;', without(person(3, '<b>Bob</b>'))], ['<b>Bob</b>', '&lt;b&gt;Bob&lt;/b&gt;', other],
    ['Local', 'Local', without(person(4, 'Other'))], ['Local', 'Local', without(person(5, 'Local'))], ['Local', 'Local', without(person(4, 'Local', EVE))],
    ['Eve', 'Eve', null], ['Eve', 'Eve', people(null, [])]]) {
    const h = await requestAs(t, 'movie');
    h.pick(name);
    assert.deepEqual(h.reads(), [name, name]);
    await h.tell({ answers: true });
    if (answer) h.options[1].resolve(answer); else h.options[1].reject(new Error('down'));
    await advance(500);
    assert.deepEqual(h.toasts, [`jellyseerr_request_as_yourself ${text}`]);
    const me = answer?.users.length === 0 ? '' : 'Me';
    assert.deepEqual(h.reads(), [me, me]);
    await h.press();
    assert.deepEqual(h.sent, [['/jellyseerr/request', 'myself']]);
  }
});

// A long list comes in two parts (LONG has yourself, `rest` answers with everybody), and until then the one who was chosen may be in neither.
const LONG = { ...people(null, [person(2, 'Me', ME)]), moreUsers: true }, BOB_THERE = BOB.replaceAll('-', '');
const NOT_FOUND = 'jellyseerr_request_as_yourself &lt;b&gt;Bob&lt;/b&gt;', NOT_ALLOWED = 'jellyseerr_request_as_not_allowed';
/** Three ways to a window that has to find Bob again: number 2, which is yourself in the Seerr of now. */
async function bobAgain(t, way) {
  const kind = way === 'its season window is opened again' ? 'season' : 'movie', rests = [];
  const h = await requestAs(t, kind, BEFORE, { fetchRequestableUsers: () => { const rest = deferred(); rests.push(rest); return rest.promise; } });
  h.pick('<b>Bob</b>');
  const saved = async (first = LONG) => { await h.tell({ answers: true }); h.options.at(-1).resolve(first); await advance(500); };
  if (way === 'another Seerr is saved') await saved();
  else {
    h.refuse = { status: 502, responseJSON: { code: 'unreachable', message: 'Away', requestOutcome: 'not_sent' } };
    await h.press();
    h.refuse = undefined; h.sent.length = h.toasts.length = 0;
    const opening = h.open[kind]();
    await settle();
    h.options.at(-1).resolve(LONG);
    await opening; await advance(200);
  }
  return Object.assign(h, { rests, saved, answer: async (users, whole) => { rests.at(-1).resolve({ users, whole }); await advance(500); } });
}

for (const way of ['another Seerr is saved', 'its window is opened again', 'its season window is opened again']) {
  test(`who was chosen stays chosen while the rest of a long list is on its way: ${way}`, async t => {
    const early = await bobAgain(t, way);
    assert.deepEqual([early.reads(), early.toasts], [['<b>Bob</b>', '<b>Bob</b>'], []]);
    await early.press();
    assert.deepEqual(early.sent, [['/jellyseerr/request', 2, BOB]], 'the server looks them up as it sends it');

    const [bob, me] = [['<b>Bob</b>', '<b>Bob</b>'], ['Me', 'Me']];
    for (const [users, whole, shown, sent, said] of [[AFTER.users, true, ['Bob', 'Bob'], [3, BOB_THERE], []], [LONG.users, false, bob, [2, BOB], []], [LONG.users, true, me, ['myself'], [NOT_FOUND]]]) {
      const h = await bobAgain(t, way), toggle = h.shown()[0].querySelector('.jellyseerr-user-toggle');
      toggle.click();
      const row = h.document.activeElement;
      await h.answer(users, whole);
      assert.deepEqual([h.reads(), h.toasts], [shown, said]);
      const now = h.document.activeElement;
      assert.deepEqual([now === row, now.className, now.lastElementChild.textContent], said.length ? [false, 'jellyseerr-user-toggle', 'Me'] : [true, 'jellyseerr-user-item', shown[0]], 'nobody else comes under the hand');
      const names = [...h.field('user').options].map(option => option.textContent);
      assert.equal(new Set(names).size, names.length, 'nobody is there twice');
      await h.press();
      assert.deepEqual(h.sent, [['/jellyseerr/request', ...sent]]);
    }
  });
}

test('who was chosen is looked for again after a second save, before the rest of a long list was there', async t => {
  for (const [users, shown, said] of [[AFTER.users, 'Bob', []], [LONG.users, 'Me', [NOT_FOUND]]]) {
    const h = await bobAgain(t, 'another Seerr is saved');
    await h.saved({ ...LONG, servers: [server(1, 'Main'), server(5, 'Third')] });
    assert.deepEqual([h.reads(), h.toasts, h.rests.length], [['<b>Bob</b>', '<b>Bob</b>'], [], 2]);
    h.rests[0].resolve({ users: [], whole: true }); // Of the save before: it does not count any more.
    await h.answer(users, true);
    assert.deepEqual([h.reads(), h.toasts], [[shown, shown], said]);
  }
});

test('somebody chosen by hand while the rest of a long list is on its way stays chosen, whoever was meant before', async t => {
  for (const users of [AFTER.users, LONG.users]) {
    const h = await bobAgain(t, 'another Seerr is saved');
    h.pick('Me');
    await h.answer(users, true);
    assert.deepEqual([h.reads(), h.toasts], [['Me', 'Me'], []]);
  }
});

test('once a Seerr that does not answer has made it your own request again, a list that comes late does not change that', async t => {
  for (const first of [LONG, { ...LONG, users: AFTER.users }, { ...LONG, users: [] }]) {
    const h = await bobAgain(t, 'another Seerr is saved');
    if (first !== LONG) await h.saved(first);
    await h.tell({ answers: true });
    h.options.at(-1).reject(new Error('down'));
    await advance(500);
    assert.deepEqual(h.toasts, [`jellyseerr_request_as_yourself ${first.users === AFTER.users ? 'Bob' : '&lt;b&gt;Bob&lt;/b&gt;'}`]);
    assert.equal(h.shown()[0].querySelector('.jellyseerr-user-note').textContent, 'discovery_filter_loading', 'the others are still on their way');
    await h.answer(AFTER.users, true);
    assert.deepEqual([h.reads(), h.toasts.length], [['Me', 'Me'], 1]);
    await h.press();
    assert.deepEqual(h.sent, [['/jellyseerr/request', 'myself']]);
  }
});

// #5735: Seerr does not take a request, and does not give its servers either as the window is opened again.
const AWAY = { status: 502, responseJSON: { code: 'unreachable', message: 'Away', requestOutcome: 'not_sent' } };
const NO_OPTIONS = 'jellyseerr_err_load_server_options', [CHOSEN_BOB, CHOSEN_ME] = [['<b>Bob</b>', '<b>Bob</b>'], ['Me', 'Me']];
/** A window with a request for `name` that was refused; `again` opens it with these options, or without any. */
async function refusedFor(t, kind, name = '<b>Bob</b>') {
  const rests = [];
  const h = await requestAs(t, kind, BEFORE, { fetchRequestableUsers: () => { const rest = deferred(); rests.push(rest); return rest.promise; } });
  h.allowConsoleError(/advanced options|Failed to request movie/);
  if (kind === 'fourK') h.choose('server', '1');
  h.pick(name);
  h.refuse = AWAY;
  await h.press();
  h.refuse = undefined; h.sent.length = h.toasts.length = 0;
  return Object.assign(h, { answer: async (users, whole) => { rests.at(-1)?.resolve({ users, whole }); await advance(500); },
    async again(options, meanwhile) {
      const opening = h.open[kind]();
      await settle();
      meanwhile?.();
      if (options) h.options.at(-1).resolve(options); else h.options.at(-1).reject(new Error('down'));
      await opening; await advance(200);
    } });
}

for (const kind of ['movie', 'fourK', 'season', 'collection']) {
  test(`a refused ${kind} request for somebody else stays theirs when its window opens again without Seerr's options`, async t => {
    const h = await refusedFor(t, kind);
    await h.tell({ answers: true });
    for (const refuse of [AWAY, undefined]) { // It can be refused once more.
      await h.again();
      const shown = [h.reads(), [...h.toasts]];
      h.refuse = refuse;
      await h.press();
      assert.deepEqual([...shown, h.sent], [CHOSEN_BOB, [NO_OPTIONS], [['/jellyseerr/request', 2, BOB]]], 'the server looks them up as it sends it');
      h.sent.length = h.toasts.length = 0;
    }
  });

  test(`a ${kind} window without Seerr's options finds the one it is for in the people of now, or says that it is your own request`, async t => {
    for (const [users, whole, shown, sent, said] of [[AFTER.users, true, ['Bob', 'Bob'], [3, BOB_THERE], []], [[], false, CHOSEN_BOB, [2, BOB], []], [LONG.users, true, CHOSEN_ME, ['myself'], [NOT_FOUND]]]) {
      const h = await refusedFor(t, kind);
      await h.again();
      await h.answer(users, whole);
      assert.deepEqual([h.reads(), h.toasts], [shown, [NO_OPTIONS, ...said]]);
      await h.press();
      assert.deepEqual(h.sent, [['/jellyseerr/request', ...sent]]);
    }
  });
}

for (const kind of ['movie', 'season', 'collection']) {
  test(`a ${kind} window that opened without Seerr's options lists its people all the same, and its servers after the next save`, async t => {
    const h = await requestAs(t, kind), bodies = [];
    h.allowConsoleError(/advanced options/);
    h.api.fetchRequestableUsers = async () => ({ users: BEFORE.users, whole: true });
    h.JE.core.api.plugin = async (path, { body }) => { bodies.push([body.serverId, body.profileId, body.userId, body.requestedFor?.jellyfinUserId]); return {}; };
    const without = async () => {
      if (h.shown()[0]) { h.shown()[0].querySelector('.jellyseerr-modal-button-secondary').click(); await advance(500); }
      const opening = h.open[kind]();
      await settle();
      h.options.at(-1).reject(new Error('down'));
      await opening; await advance(200);
    };
    await without();
    assert.deepEqual(h.reads(), CHOSEN_ME);
    h.pick('<b>Bob</b>');
    await h.press();
    await without();
    h.pick('Eve');
    await h.tell({ answers: true });
    h.options.at(-1).resolve(AFTER);
    await advance(500);
    assert.deepEqual([h.reads(), h.field('server').value], [['Eve', 'Eve'], '1']);
    h.choose('server', '2');
    await h.press();
    assert.deepEqual(bodies, [[undefined, undefined, 2, BOB], [2, 1, 1, EVE]]);
  });
}

for (const kind of ['movie', 'season', 'collection']) {
  test(`a refused ${kind} request for somebody else says that it is your own where "Request as" is not offered any more`, async t => {
    // (All options go with their right, which can be read again only as the window opens.)
    for (const right of ['canSetRequestUser', 'shouldShowAdvanced']) for (const options of [BEFORE, null]) {
      const h = await refusedFor(t, kind), lose = () => { h.api[right] = () => false; };
      if (right === 'canSetRequestUser') lose();
      await h.again(options, lose);
      assert.equal(h.field('user'), null);
      assert.deepEqual(h.toasts, [...(options ? [] : [NO_OPTIONS]), `${NOT_ALLOWED} &lt;b&gt;Bob&lt;/b&gt;`], 'nobody was looked up');
      await h.press();
      assert.deepEqual(h.sent, [['/jellyseerr/request', 'myself']]);
    }
  });
}

/** Presses Request on the card of film 7, which asks for it at once where no options are offered. */
async function pressCard(h) {
  if (!h.ui.configureRequestButton) h.load('jellyseerr/ui/ui-buttons.js');
  const button = h.document.body.appendChild(h.document.createElement('button'));
  h.ui.configureRequestButton(button, { id: 7, mediaType: 'movie', title: 'Film' }, true, true);
  button.click();
  await advance(200);
}
for (const kind of ['movie', 'season', 'collection']) {
  test(`a refused ${kind} request for somebody else does not become your own without a word where no options are offered any more`, async t => {
    for (const [on, why] of [[false, 'jellyseerr_request_as_off'], [true, NOT_ALLOWED]]) for (const name of ['<b>Bob</b>', 'Me']) {
      const h = await refusedFor(t, kind, name);
      h.JE.pluginConfig.JellyseerrShowAdvanced = on;
      h.api.shouldShowAdvanced = () => false;
      // The second time it is your own that was refused.
      for (const said of [name === 'Me' ? [] : [`${why} &lt;b&gt;Bob&lt;/b&gt;`], []]) {
        h.refuse = AWAY;
        if (kind === 'movie') await pressCard(h);
        else {
          await h.open[kind](); await advance(200);
          assert.equal(h.field('user'), null);
          assert.deepEqual(h.toasts, said, 'before anything is sent');
          await h.press();
        }
        assert.deepEqual([h.toasts.filter(text => text.includes('request_as')), h.sent], [said, [['/jellyseerr/request', 'myself']]]);
        h.sent.length = h.toasts.length = 0;
      }
    }
  });
}

test('a film asked for with its collection for somebody else is not said to be your own request, until it is refused again', async t => {
  const h = await refusedFor(t, 'movie');
  h.allowConsoleError(/Failed to request movie/);
  h.api.fetchCollectionDetails = async () => ({ parts: [{ id: 7, title: 'Film' }] });
  const opening = h.open.collection();
  await settle();
  h.options.at(-1).resolve(BEFORE);
  await opening; await advance(200);
  h.pick('Eve');
  // (An open window keeps its options when the setting goes.)
  h.JE.pluginConfig.JellyseerrShowAdvanced = false;
  h.api.shouldShowAdvanced = () => false;
  h.refuse = AWAY;
  await h.press();
  assert.deepEqual([h.sent, h.toasts.filter(text => text.includes('request_as'))], [[['/jellyseerr/request', 3, EVE]], []]);
  h.sent.length = h.toasts.length = 0;
  await pressCard(h);
  assert.deepEqual([h.sent, h.toasts.filter(text => text.includes('request_as'))],
    [[['/jellyseerr/request', 'myself']], ['jellyseerr_request_as_off &lt;b&gt;Bob&lt;/b&gt;']]);
});

test('a collection opens again for who it was for while a film of it was not taken, and for yourself once all were', async t => {
  for (const [refused, shown] of [[[3], CHOSEN_BOB], [[], CHOSEN_ME]]) {
    const h = await requestAs(t, 'collection', BEFORE, { fetchCollectionDetails: async () => ({ parts: [2, 3, 4].map(id => ({ id, title: `Film ${id}` })) }) });
    h.allowConsoleError(/Failed to request movie/);
    h.JE.core.api.plugin = async (path, { body }) => { if (refused.includes(body.mediaId)) throw AWAY; return {}; };
    h.pick('<b>Bob</b>');
    await h.press();
    const opening = h.open.collection();
    await settle();
    h.options.at(-1).resolve(BEFORE);
    await opening; await advance(200);
    assert.deepEqual(h.reads(), shown);
  }
});

test('a collection that was not taken opens again with the films that were ticked, and another one with all of its own', async t => {
  const h = await requestAs(t, 'collection', BEFORE, { fetchCollectionDetails: async () => ({ parts: [2, 3, 4, 5].map(id => ({ id, title: `Film ${id}` })) }) });
  h.allowConsoleError(/Failed to request movie/);
  const box = id => h.shown()[0].querySelector(`#movie-${id}`), ticked = () => [2, 3, 4, 5].filter(id => box(id).checked);
  const again = async collection => {
    const opening = h.ui.showCollectionRequestModal(collection, 'Saga');
    await settle();
    h.options.at(-1).resolve(BEFORE);
    await opening; await advance(200);
  };
  assert.deepEqual(ticked(), [2, 3, 4, 5]);
  for (const id of [3, 5]) { box(id).checked = false; box(id).dispatchEvent(new h.window.Event('change', { bubbles: true })); }
  h.refuse = AWAY;
  await h.press();
  await again(9);
  assert.deepEqual(ticked(), [2, 4]);
  assert.equal(h.shown()[0].querySelector('#jellyseerr-select-all-movies').indeterminate, true, 'and "Select All" says so');
  h.shown()[0].querySelector('.jellyseerr-modal-button-secondary').click(); await advance(500);
  await again(10);
  assert.deepEqual(ticked(), [2, 3, 4, 5]);
});

test('a collection forgets the films that were ticked once none of them can be requested any more', async t => {
  // (One of the two that were ticked is requested meanwhile, or both; film 6 is new in the collection.)
  for (const [requested, ticked, all] of [[[2], [4], false], [[2, 4], [3, 5, 6], true]]) {
    let parts = [2, 3, 4, 5].map(id => ({ id, title: `Film ${id}` }));
    const h = await requestAs(t, 'collection', BEFORE, { fetchCollectionDetails: async () => ({ parts }) });
    h.allowConsoleError(/Failed to request movie/);
    const box = id => h.shown()[0].querySelector(`#movie-${id}`);
    for (const id of [3, 5]) box(id).checked = false;
    h.pick('Eve');
    h.refuse = AWAY;
    await h.press();
    parts = [...parts.map(part => requested.includes(part.id) ? { ...part, mediaInfo: { status: 3 } } : part), { id: 6, title: 'Film 6' }];
    const opening = h.open.collection();
    await settle();
    h.options.at(-1).resolve(BEFORE);
    await opening; await advance(200);
    assert.deepEqual([[2, 3, 4, 5, 6].filter(id => box(id).checked), h.shown()[0].querySelector('#jellyseerr-select-all-movies').checked], [ticked, all]);
    assert.deepEqual(h.reads(), ['Eve', 'Eve'], 'who it is for stays');
  }
});

for (const kind of ['movie', 'season', 'collection']) {
  test(`the options leave a ${kind} window when this account may not choose any in the Seerr of now, and its request is a plain one`, async t => {
    for (const open of [true, false]) {
      const { live, change } = liveFixture(), bodies = [];
      const h = requestDialogs(t, { live });
      h.JE.core.api.plugin = async (path, { body }) => { bodies.push([body.mediaId, body.serverId, body.userId]); return {}; };
      const opening = h.open[kind]();
      await settle();
      const shown = () => h.dialogs().find(one => one.getAttribute('aria-hidden') !== 'true');
      if (open) { h.options[0].resolve(BEFORE); await opening; await advance(200); change({ answers: true }); }
      h.api.shouldShowAdvanced = () => false;
      h.options.at(-1).resolve(BEFORE);
      await opening; await advance(500);
      assert.equal(shown().querySelector('.jellyseerr-advanced-options'), null, open ? 'saved while it is open' : 'as it opens');
      assert.ok(shown().contains(h.document.activeElement), 'a remote still has a place in the window');
      shown().querySelector('.jellyseerr-modal-button-primary').click(); await advance(200);
      assert.deepEqual(bodies, [[{ movie: 7, season: 42, collection: 2 }[kind], undefined, undefined]]);
      assert.deepEqual(h.toasts.filter(text => /options/.test(text)), []);
    }
  });
}

for (const held of [false, true]) test(`OK of a remote, ${held ? 'still held down' : 'pressed'} as all options leave a request window, does not send the request`, async t => {
  const h = await requestAs(t, 'movie');
  h.document.documentElement.classList.add('layout-tv');
  h.field('server').focus();
  h.window.dispatchEvent(new h.window.KeyboardEvent('keyup', { key: 'Enter' })); // Of the press that opened the window.
  h.api.shouldShowAdvanced = () => false;
  await h.tell({ answers: true });
  h.options[1].resolve(BEFORE);
  await advance(500);
  assert.equal(h.field('server'), null);
  assert.ok(h.shown()[0].contains(h.document.activeElement), 'a remote still has a place in the window');
  pressEnter(h, held); await advance(200);
  assert.deepEqual(h.sent, []);
});

test('an override rule that names people goes by the number of who was chosen, but not by one they had in another Seerr', async t => {
  // (The last two were away a moment ago, and the last one still is: what a page heard then does not say which Seerr it is.)
  const AWAY_NOW = { active: false, userFound: false, reason: 'unreachable' };
  for (const [now, profile, away, still] of [['a', 9], ['b', 8], ['b', 8, AWAY_NOW], ['b', 8, AWAY_NOW, true]]) {
    const h = await requestAs(t, 'movie', inSeerr('a')), film = { id: 7, originalLanguage: 'ja' }, bodies = [];
    h.allowConsoleError(/advanced options/);
    const rule = (id, more) => ({ id, radarrServiceId: 1, ...more });
    let status = { active: true, userFound: true, seerr: now };
    h.JE.core.api.fetch = async url => /overrideRule/.test(url) ? [rule(1, { profileId: 8 }), rule(2, { users: '2', language: 'ja', profileId: 9 })] : /radarr/.test(url) ? [server(1, 'Main')]
      : /user-status/.test(url) ? status : {};
    h.pick('<b>Bob</b>');
    h.refuse = AWAY; await h.press();
    await h.tell({ answers: true });
    if (away) { const back = status; status = away; await h.api.checkUserStatus(); if (!still) status = back; }
    const opening = h.ui.showMovieRequestModal(7, 'Film', film);
    await settle();
    h.options.at(-1).reject(new Error('down'));
    await opening; await advance(200);
    h.JE.core.api.plugin = async (path, { body }) => { bodies.push([body.userId, body.requestedFor, body.profileId]); return {}; };
    await h.press();
    assert.deepEqual(JSON.parse(JSON.stringify(bodies)), [[2, { jellyfinUserId: BOB, name: '<b>Bob</b>' }, profile]], `${now} ${away?.reason} ${still}`);
  }
});

test('somebody without a Jellyfin account whose number or name is somebody else in another Seerr is not in the list twice', async t => {
  for (const [known, names] of [[person(7, 'Local'), ['Me', 'Local']], [person(4, 'Other'), ['Me', 'Other']]]) {
    const h = await requestAs(t, 'movie', BEFORE, { fetchRequestableUsers: async () => ({ users: [...LONG.users, known], whole: false }) });
    h.pick('Local');
    await h.tell({ answers: true });
    h.options.at(-1).resolve({ ...LONG, users: [...LONG.users, known] });
    await advance(500);
    assert.deepEqual([...h.field('user').options].map(option => option.textContent), names);
    assert.deepEqual([h.reads(), h.toasts], [CHOSEN_ME, ['jellyseerr_request_as_yourself Local']]);
    await h.press();
    assert.deepEqual(h.sent, [['/jellyseerr/request', 'myself']]);
  }
});

test('a request sent before the page has heard of another Seerr says who is meant, for the server to look up', async t => {
  const h = await requestAs(t, 'movie');
  h.pick('Eve');
  await h.tell({ answers: true });
  await h.press();
  assert.deepEqual(h.sent, [['/jellyseerr/request', 3, EVE]]);
  h.options[1].resolve(people(null, [person(3, 'Me', ME)]));
  await advance(500);
  assert.equal(h.toasts.some(text => text.includes('request_as')), false, 'nothing is said of a dialog that is gone');
});

test('the Seerr saved last decides, whichever answers first', async t => {
  const h = await requestAs(t, 'movie');
  h.pick('Eve');
  await h.tell({ answers: true });
  await h.tell({ answers: true });
  h.options[2].resolve(people(null, [person(8, 'Me', ME), person(9, 'Eve', EVE)]));
  h.options[1].resolve(people(null, [person(3, 'Me', ME)]));
  await advance(500);
  assert.deepEqual(h.reads(), ['Eve', 'Eve']);
  await h.press();
  assert.deepEqual(h.sent, [['/jellyseerr/request', 9, EVE]]);
});

for (const kind of ['movie', 'season', 'collection']) {
  test(`a ${kind} dialog still loading as another Seerr is saved asks that one too`, async t => {
    const { live, change } = liveFixture();
    const h = requestDialogs(t, { live }), title = deferred();
    Object.assign(h.JE.pluginConfig, { JellyseerrEnabled: true });
    for (const read of ['fetchTvShowDetails', 'fetchCollectionDetails']) { const answer = h.api[read]; h.api[read] = async (...args) => { await title.promise; return answer(...args); }; }
    const opening = h.open[kind]();
    await settle();
    assert.equal(h.dialogs().length, 1);
    change({ answers: true });
    await advance(200);
    title.resolve();
    h.options[0].resolve(BEFORE);
    await opening; await advance(200);
    assert.equal(h.options.length, 2);
    h.options[1].resolve(AFTER);
    await advance(200);
    const [open] = h.dialogs().filter(one => one.getAttribute('aria-hidden') !== 'true');
    assert.deepEqual([...open.querySelector(`#${kind === 'season' ? 'tv' : 'movie'}-user`).options].map(({ value, textContent }) => `${value} ${textContent}`), ['1 Eve', '2 Me', '3 Bob', '4 Local']);
  });

  test(`a ${kind} request the server knows nobody for says why, and nothing of it is another person's`, async t => {
    const h = await requestAs(t, kind);
    h.pick('<b>Bob</b>');
    h.refuse = UNKNOWN;
    if (kind === 'collection') h.expectConsoleError(/Failed to request movie 2/);
    await h.press();
    assert.equal(h.toasts.length, 1);
    assert.match(h.toasts[0], /jellyseerr_err_request_as_unknown/);
    if (kind === 'collection') return;
    // Its dialog opens with what was chosen: for the same person, by whom they are in the Seerr of now.
    for (const [answer, reads, said] of [[AFTER, 'Bob', 1], [people(1, [person(1, 'Me', ME), person(2, 'Eve', EVE)]), 'Me', 2]]) {
      const opening = h.open[kind]();
      await settle();
      h.options.at(-1).resolve(answer);
      await opening; await advance(200);
      assert.deepEqual(h.reads(), [reads, reads]);
      assert.equal(h.toasts.length, said);
      h.shown()[0].querySelector('.jellyseerr-modal-button-secondary').click();
      await advance(500);
    }
    assert.equal(h.toasts[1], 'jellyseerr_request_as_yourself &lt;b&gt;Bob&lt;/b&gt;');
  });
}

test('a collection request whose folder is gone says so', async t => {
  const h = await requestAs(t, 'collection');
  h.expectConsoleError(/Failed to request movie 2/);
  h.refuse = { status: 409, responseJSON: { code: 'folder_unknown', message: 'The folder', requestOutcome: 'not_sent' } };
  await h.press();
  assert.match(h.toasts.join(), /jellyseerr_err_folder_unknown/);
});

// The server, quality, folder and tags of one Seerr are only numbers and names in another (#5413); `seerr` says which one it is.
const CHOICE = ['2', '2', '/b'], DEFAULTS = ['1', '1', '/a'];
const values = h => ['server', 'quality', 'folder'].map(name => h.field(name).value);
const choose = h => { h.choose('server', '2'); h.choose('quality', '2'); h.choose('folder', '/b'); };
const inSeerr = (seerr, second = 'Other', more = {}) => ({ ...BEFORE, servers: [server(1, 'Main'), server(2, second, undefined, more)], seerr });

test('a choice does not go into another Seerr whose servers have the same numbers and names', async t => {
  const h = await dialog(t, 'movie', inSeerr('a'));
  choose(h);
  for (const [seerr, expected] of [['a', CHOICE], ['b', DEFAULTS]]) {
    await h.tell({ answers: true });
    h.options.at(-1).resolve({ ...inSeerr(seerr), currentUserId: null });
    await advance(500);
    assert.deepEqual(values(h), expected, seerr);
  }
});

for (const kind of ['movie', 'season']) {
  test(`what was chosen for a ${kind} request that was not taken is offered again only for the same server of the same Seerr`, async t => {
    for (const [what, first, now, expected] of [
      ['the same Seerr', inSeerr('a'), inSeerr('a'), CHOICE],
      ['another server with its number', inSeerr('a'), inSeerr('a', 'Elsewhere'), DEFAULTS],
      ['another one, for somebody who does not read the names', inSeerr('a', 'Radarr 2', { key: 'x' }), inSeerr('a', 'Radarr 2', { key: 'y' }), DEFAULTS],
      ['another Seerr', inSeerr('a'), inSeerr('b'), DEFAULTS]]) {
      const h = await requestAs(t, kind, first);
      choose(h);
      h.pick('Eve');
      h.refuse = { status: 409, responseJSON: { code: 'folder_unknown', message: 'The folder', requestOutcome: 'not_sent' } };
      await h.press();
      const opening = h.open[kind]();
      await settle();
      h.options.at(-1).resolve(now);
      await opening; await advance(200);
      assert.deepEqual(values(h), expected, what);
      assert.deepEqual(h.reads(), ['Eve', 'Eve'], 'who it is for is known by the account');
    }
  });
}

for (const kind of ['movie', 'season', 'collection']) {
  test(`a ${kind} request says which Seerr its choice was made in, for the server to compare`, async t => {
    for (const more of [{}, { unread: true, qualityProfiles: [], rootFolders: [] }]) {
      const h = await requestAs(t, kind, inSeerr('a', 'Other', more)), bodies = [];
      h.JE.core.api.plugin = async (path, { body }) => { bodies.push([body.serverId, body.seerr]); return {}; };
      h.choose('server', '2');
      await h.press();
      assert.deepEqual(bodies, [[2, 'a']]);
    }
  });
}

test('the films of a collection still to come as another Seerr is saved are not requested there with the choice of before, and the page says so', async t => {
  const h = await requestAs(t, 'collection', inSeerr('a'), { fetchCollectionDetails: async () => ({ parts: [2, 3, 4].map(id => ({ id, title: `Film ${id}` })) }) });
  h.expectConsoleError(/Failed to request movie/);
  const taken = [];
  let saved = 'a';
  h.JE.core.api.plugin = async (path, { body }) => {
    if (body.serverId !== undefined && 'seerr' in body && body.seerr !== saved) throw { status: 409, responseJSON: { code: 'folder_unknown', message: 'The folder', requestOutcome: 'not_sent' } };
    taken.push([body.mediaId, body.serverId, saved]);
    saved = 'b';
    return {};
  };
  choose(h);
  await h.press(); await advance(500);
  assert.deepEqual(taken, [[2, 2, 'a']]);
  assert.match(h.toasts.at(-1), /requested_count 1 .*failed_count 2 .*jellyseerr_err_folder_unknown/);
});

for (const kind of ['movie', 'season', 'collection']) {
  test(`"Request as" leaves an open ${kind} dialog when this account may not use it in the Seerr saved meanwhile`, async t => {
    for (const right of ['canSetRequestUser', 'shouldShowAdvanced']) for (const [name, said] of [['Eve', [`${NOT_ALLOWED} Eve`]], ['Me', []]]) {
      const h = await requestAs(t, kind);
      h.pick(name);
      h.shown()[0].querySelector('.jellyseerr-user-toggle').focus();
      h.api[right] = () => false;
      await h.tell({ answers: true });
      h.options[1].resolve(AFTER);
      await advance(500);
      assert.ok(!h.field('user') && !h.shown()[0].querySelector('.jellyseerr-user-picker'), 'its people are gone');
      assert.ok(h.shown()[0].contains(h.document.activeElement), 'a remote still has a place in the dialog');
      assert.deepEqual(h.toasts, said);
      await h.press();
      assert.deepEqual(h.sent, [['/jellyseerr/request', 'myself']]);
    }
  });
}

test('a dialog closed before its lists are there says nothing of the person chosen before', async t => {
  const h = await requestAs(t, 'movie');
  h.pick('<b>Bob</b>');
  h.refuse = UNKNOWN;
  await h.press();
  const opening = h.open.movie();
  await settle();
  h.shown()[0].querySelector('.jellyseerr-modal-button-secondary').click();
  await advance(500);
  h.options.at(-1).resolve(people(1, [person(1, 'Me', ME)]));
  await opening; await advance(200);
  assert.equal(h.toasts.length, 1);
});

test('"Request as" keeps the focus when its people are listed anew', async t => {
  const h = await requestAs(t, 'movie');
  h.shown()[0].querySelector('.jellyseerr-user-toggle').focus();
  await h.tell({ answers: true });
  h.options[1].resolve(AFTER);
  await advance(500);
  const toggle = h.shown()[0].querySelector('.jellyseerr-user-toggle');
  assert.ok(toggle.isConnected && h.document.activeElement === toggle);
});

test('the quota line leaves an open dialog with its setting', async t => {
  const h = await dialog(t, 'movie');
  assert.ok(h.shown()[0].querySelector('.jellyseerr-quota-chip'));
  await h.set({ JellyseerrShowQuotaInfo: false });
  assert.equal(h.shown()[0].querySelector('.jellyseerr-quota-chip'), null);
});

/** The More Info window of a title. */
async function moreInfo(t, { type = 'movie', config = {}, details, ...rest } = {}) {
  const { live, change } = liveFixture();
  const now = { details: type === 'tv' ? show(1) : movie(1, { overview: 'Before' }), asked: 0 };
  const h = moreInfoHarness(t, { ...rest, je: { live }, config: { JellyseerrEnabled: true, ...config },
    details: details ?? (async () => { now.asked++; return structuredClone(now.details); }) });
  h.window.history.back = () => h.window.dispatchEvent(new h.window.PopStateEvent('popstate', { state: null }));
  await h.P.open(1, type);
  await h.settle();
  const page = { h, now,
    window: () => { const modal = h.modal; return modal && !modal._isClosing ? modal : null; },
    find: selector => h.document.querySelector(`.je-more-info-modal ${selector}`),
    async tell(what) { now.asked = 0; change(what); await h.settle(); await h.settle(); },
    async set(values) { Object.assign(h.JE.pluginConfig, values); await page.tell({ config: Object.keys(values) }); } };
  return page;
}

test('More Info goes with Seerr, also with a QR code over it', async t => {
  const m = await moreInfo(t);
  m.h.JE.core.ui.isTvLayout = () => true;
  const link = Object.assign(m.h.document.createElement('button'), { type: 'button' });
  link.dataset.qr = 'https://www.themoviedb.org/movie/1?language=en';
  link.setAttribute('aria-label', m.h.internal.phoneLabel('TMDB'));
  m.h.window.HTMLCanvasElement.prototype.getContext = () => ({ fillRect() {} });
  m.window().appendChild(link);
  link.click();
  assert.ok(m.find('.je-phone'));
  await m.set({ JellyseerrEnabled: false });
  assert.equal(m.window(), null);
});

test('its request buttons are those of the settings of now, for films and for series', async t => {
  for (const [type, setting] of [['movie', 'JellyseerrEnable4KRequests'], ['tv', 'JellyseerrEnable4KTvRequests']]) {
    const m = await moreInfo(t, { type });
    const actions = () => m.find('[data-mount="je-actions"]').innerHTML;
    const before = actions(), content = m.find('.modal-content');
    assert.equal(m.find('.jellyseerr-split-arrow'), null);
    await m.set({ [setting]: true });
    assert.ok(m.find('.jellyseerr-split-arrow'), type);
    await m.set({ [setting]: false });
    assert.equal(actions(), before);
    assert.equal(m.find('.modal-content'), content, 'the rest stays as it is');
    assert.equal(m.now.asked, 0);
  }
});

test('with other answers of Seerr it is asked for again and drawn where it was read', async t => {
  const m = await moreInfo(t, { ratings: async () => ({ rt: { criticsScore: 90, url: 'https://www.rottentomatoes.com/x' } }) });
  const modal = m.window(), content = m.find('.modal-content');
  await m.tell({ answers: true });
  assert.equal(m.now.asked, 1);
  assert.equal(m.find('.modal-content'), content, 'the same title is not drawn again');
  const ratings = m.find('.je-more-info-rating-percent').textContent;
  m.find('.modal-container').scrollTop = 300;
  m.now.details = movie(1, { overview: 'After', mediaInfo: { status: 5, jellyfinMediaId: 'lib-1' } });
  await m.tell({ answers: true });
  assert.equal(m.window(), modal);
  assert.match(modal.textContent, /After/);
  assert.equal(m.find('.jellyseerr-request-button:not([disabled])'), null, 'available now');
  assert.equal(m.find('.modal-container').scrollTop, 300);
  assert.equal(m.find('.je-more-info-rating-percent').textContent, ratings);
  const { fetchMediaDetails } = m.h.internal;
  m.h.internal.fetchMediaDetails = async () => { throw new Error('down'); };
  await m.tell({ answers: true });
  assert.match(modal.textContent, /After/, 'what is shown stays while Seerr is away');
  m.h.internal.fetchMediaDetails = fetchMediaDetails;
  m.now.details = null;
  await m.tell({ answers: true });
  assert.equal(m.window(), null, 'a title the viewer may not see any more');
});

test('a title Seerr has no ratings for keeps its TMDB score when it is drawn again', async t => {
  let overview = 'Before';
  const m = await moreInfo(t, { details: async () => movie(1, { overview, voteAverage: 7.4 }), ratings: async () => { throw new Error('404'); } });
  const score = () => m.find('[data-mount="ratings"]').textContent.trim();
  assert.equal(score(), '74%');
  overview = 'After';
  await m.tell({ answers: true });
  assert.match(m.window().textContent, /After/);
  assert.equal(score(), '74%');
  assert.equal(m.find('.je-more-info-ratings-skeleton'), null, 'nothing is on its way any more');
});

test('its streaming row follows the region', async t => {
  const providers = (region, name) => ({ iso_3166_1: region, flatrate: [{ id: 1, name, logoPath: '/x.png' }] });
  const m = await moreInfo(t, { config: { DEFAULT_REGION: 'US' }, details: async () => movie(1, { watchProviders: [providers('US', 'American'), providers('DE', 'German'), providers('FR', 'French')] }) });
  const row = () => m.find('.je-more-info-providers-list').getAttribute('title');
  assert.equal(row(), 'US');
  await m.set({ DEFAULT_REGION: 'DE' });
  assert.equal(row(), 'DE');
  m.h.JE.jellyseerrAPI.getStreamingRegion = async () => (m.h.JE.jellyseerrAPI.streamingRegion = 'FR');
  await m.set({ ElsewhereUseSeerrRegion: true });
  assert.equal(row(), 'FR');
  m.h.JE.userConfig.elsewhere = { Region: 'US' };
  await m.set({ ElsewhereUseSeerrRegion: false });
  assert.equal(row(), 'US');
});

test('its words follow the language, those of its Close and Refresh too', async t => {
  const m = await moreInfo(t);
  m.h.JE.t = key => `de ${key}`;
  await m.tell({ words: true });
  assert.match(m.find('.modal-close').getAttribute('aria-label'), /^de /);
  assert.match(m.find('.modal-refresh').title, /^de /);
  assert.match(m.find('.overview-section h3').textContent, /^de /);
});

test('a request that goes through while it is asked for again stays in it', async t => {
  const m = await moreInfo(t), older = deferred();
  realRequests(m.h, async () => ({ id: 7 }));
  m.h.internal.fetchMediaDetails = () => older.promise;
  await m.tell({ answers: true });
  m.find('.jellyseerr-request-button').click();
  await m.h.settle();
  assert.equal(m.find('.jellyseerr-request-button:not([disabled])'), null);
  older.resolve(movie(1, { overview: 'After' }));
  await m.h.settle();
  assert.match(m.window().textContent, /After/);
  assert.equal(m.find('.jellyseerr-request-button:not([disabled])'), null, 'Seerr did not know of it when it was asked');
});

test('More Info waits while a dialog is over it or its request is on the way', async t => {
  const answer = deferred();
  const m = await moreInfo(t, { api: { requestMedia: () => answer.promise } });
  m.find('.jellyseerr-request-button').click();
  await m.tell({ answers: true });
  assert.equal(m.now.asked, 0);
  answer.resolve({ media: { status: 2 } });
  await m.h.settle();
  m.h.document.body.classList.add('jellyseerr-modal-is-open');
  await m.tell({ answers: true });
  assert.equal(m.now.asked, 0);
  m.h.document.body.classList.remove('jellyseerr-modal-is-open');
  await m.tell({ answers: true });
  assert.equal(m.now.asked, 1);
});

for (const [kind, side] of [['movie', 'movie'], ['season', 'tv']]) test(`the quota line of the ${kind} window has its place from the start once it was seen, and never an old number`, async t => {
  const h = requestDialogs(t), quota = remaining => ({ [side]: { limit: 5, used: 5 - remaining, remaining, days: 7 } });
  const reads = [];
  h.api.fetchUserQuota = () => { const read = deferred(); reads.push(read); return read.promise; };
  h.api.shouldShowAdvanced = () => false;
  Object.assign(h.api, { fetchAdvancedRequestData: async () => said(server(1, 'Main')) });
  const open = async () => { await h.open[kind](); await settle(); return h.dialogs().at(-1); };
  const line = dialog => dialog.querySelector('.jellyseerr-quota-chip');
  const first = await open();
  assert.equal(line(first), null, 'nobody knows yet whether there is a quota');
  reads[0].resolve(quota(4)); await settle();
  assert.equal(line(first).style.visibility, '');
  const few = dialog => line(dialog).classList.contains('jellyseerr-quota-chip-warning');
  assert.equal(few(first), false);
  first.querySelector('.jellyseerr-modal-button-secondary').click(); await advance(400);
  const second = await open(), body = second.querySelector('.jellyseerr-modal-body');
  assert.equal(line(second).style.visibility, 'hidden');
  assert.equal(body.firstElementChild, line(second));
  const below = [...body.children].slice(1);
  reads[1].resolve(quota(1)); await settle();
  assert.equal(line(second).style.visibility, '');
  assert.equal(few(second), true, 'the number of now');
  assert.deepEqual([...body.children].slice(1), below, 'nothing else moved');
  second.querySelector('.jellyseerr-modal-button-secondary').click(); await advance(400);
  h.signIn('guest');
  assert.equal(line(await open()), null, 'another person: nothing of the one before');
});
