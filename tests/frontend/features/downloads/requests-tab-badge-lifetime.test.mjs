// The pending count on the Requests tab: whose count it is, where it is drawn, and when it is asked for. What an
// approver sees is in features-requests-tab-badge.test.mjs (upstream's own tests).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../../helpers/harness.mjs';
import { liveFixture } from '../../helpers/live.mjs';
import { advance, settle } from '../../helpers/runtime/clock.mjs';

const HOME = 'http://jellyfin.test/web/index.html#/home';
const TABS = `<div class="emby-tabs-slider"><button class="emby-tab-button" data-index="0"><div class="emby-button-foreground">Home</div></button>
<button id="requests-button" class="emby-tab-button" data-index="2"><div class="emby-button-foreground">Requests</div></button></div>
<div class="tabContent" data-index="2"><div class="jellyfinenhanced requests"></div></div>`;
const LINK = '<div class="je-header-actions-host"><a id="je-native-tab-link-requests"><span class="material-icons">download</span></a><button id="je-header-launcher"></button></div>';
const POLL_MS = 30_000;

/** `reply(call, path, options)` answers the call with that number, counted from 1: a value, an Error or a promise. */
function start(t, { html = TABS, url = HOME, config = {}, settings, live, globals, apiClient, reply = () => ({ canApprove: true, count: 4 }) } = {}) {
  const calls = [], userChange = [], navigated = [], tabsChanged = [], styles = [];
  const h = createHarness({ html, url, globals, apiClient, JE: { live,
    pluginConfig: { DownloadsPageEnabled: true, DownloadsTabBadgeEnabled: true, DownloadsUseNativeTab: true, DownloadsPollIntervalSeconds: 30, ...config },
    currentSettings: settings,
    t: () => undefined,
    session: { onUserChange: (name, callback) => { userChange.push(callback); return () => {}; } },
    helpers: { observeTabContainers: (id, selector, callback) => { tabsChanged.push(callback); } },
    core: {
      navigation: { onNavigate: callback => { navigated.push(callback); return () => {}; } },
      ui: { injectCss: (id, css) => { styles.push({ id, css }); } },
      api: { plugin: async (path, options) => {
        calls.push({ path, options });
        const answer = await reply(calls.length, path, options);
        if (answer instanceof Error) throw answer;
        return answer;
      } },
    },
  } });
  t.after(() => h.close());
  h.load('arr/requests/requests-tab-badge.js');
  const { document } = h.window;
  const send = (type, detail) => document.dispatchEvent(new h.window.CustomEvent(type, detail === undefined ? undefined : { detail }));
  return {
    h, calls, document, styles,
    shown: () => [...document.querySelectorAll('.je-requests-tab-badge')].map(badge => badge.textContent),
    accented: () => document.getElementById('requests-button')?.classList.contains('je-requests-tab-accent') ?? false,
    requestsChanged: shown => send('je:requests-changed', shown === undefined ? undefined : { shown }),
    userLoaded: () => send('je:user-data-loaded'),
    userChanged: () => userChange.forEach(callback => callback()),
    tabsChanged: () => tabsChanged.forEach(callback => callback()),
    async goTo(hash) { h.window.history.pushState({}, '', hash); navigated.forEach(callback => callback()); await settle(); },
  };
}

test('the count is asked for at the page\'s pace, with a request of its own each time', async t => {
  const s = start(t); await settle();
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].path, '/arr/requests/pending-count');
  assert.equal(s.calls[0].options.skipCache, true);
  await advance(POLL_MS); assert.equal(s.calls.length, 2);
  await advance(POLL_MS); assert.equal(s.calls.length, 3);
});

test('at most every 15 seconds, whatever the poll interval says', async t => {
  const s = start(t, { config: { DownloadsPollIntervalSeconds: 1 } }); await settle();
  await advance(14_000); assert.equal(s.calls.length, 1);
  await advance(1_000); assert.equal(s.calls.length, 2);
});

test('a hidden browser tab asks for nothing, and counts at once when it is shown again', async t => {
  const s = start(t); await settle();
  let hidden = true;
  Object.defineProperty(s.document, 'hidden', { configurable: true, get: () => hidden });
  await advance(3 * POLL_MS); assert.equal(s.calls.length, 1);
  hidden = false;
  s.document.dispatchEvent(new s.h.window.Event('visibilitychange')); await settle();
  assert.equal(s.calls.length, 2);
});

test('at a switch of user the number goes at once, its timer with it, and an answer on its way is dropped', async t => {
  const late = deferred();
  const s = start(t, { reply: call => call === 2 ? late.promise : { canApprove: true, count: 4 } }); await settle();
  assert.deepEqual(s.shown(), ['4']);
  s.requestsChanged(); await settle();
  s.userChanged();
  assert.deepEqual(s.shown(), []);
  assert.equal(s.calls[1].options.signal.aborted, true);
  late.resolve({ canApprove: true, count: 9 });
  await advance(3 * POLL_MS);
  s.requestsChanged(); s.tabsChanged(); await s.goTo('#/home');
  assert.deepEqual(s.shown(), []);
  assert.equal(s.calls.length, 2, 'nothing is asked before the next user\'s data is there');
  s.userLoaded(); await settle();
  assert.equal(s.calls.length, 3);
  assert.deepEqual(s.shown(), ['4']);
});

test('leaving Home ends the timer and drops an answer on its way; coming back counts again', async t => {
  const late = deferred();
  const s = start(t, { reply: call => call === 2 ? late.promise : { canApprove: true, count: call } }); await settle();
  s.requestsChanged(); await settle();
  await s.goTo('#/details?id=1');
  assert.deepEqual(s.shown(), []);
  late.resolve({ canApprove: true, count: 9 });
  await advance(3 * POLL_MS);
  assert.equal(s.calls.length, 2);
  await s.goTo('#/home');
  assert.equal(s.calls.length, 3);
  assert.deepEqual(s.shown(), ['3']);
});

test('requests that change while a count is under way are counted again, and the earlier answer is not shown', async t => {
  const early = deferred();
  const s = start(t, { reply: call => call === 1 ? early.promise : { canApprove: true, count: 3 } }); await settle();
  s.requestsChanged(); await settle();
  assert.equal(s.calls.length, 2);
  assert.deepEqual(s.shown(), ['3']);
  early.resolve({ canApprove: true, count: 4 }); await settle();
  assert.deepEqual(s.shown(), ['3']);
});

test('the refresh of the published facade counts again', async t => {
  const s = start(t); await settle();
  s.h.JE.requestsTabBadge.refresh(); await settle();
  assert.equal(s.calls.length, 2);
});

test('switched off and on again while the page is open: the number goes, nothing is asked for meanwhile, and nothing fails', async t => {
  const { live, change } = liveFixture();
  const s = start(t, { live }); await settle();
  const set = async values => { Object.assign(s.h.JE.pluginConfig, values); change({ config: Object.keys(values) }); await settle(); };
  await set({ DownloadsUseNativeTab: false });
  assert.deepEqual(s.shown(), []);
  assert.equal(s.h.JE.requestsTabBadge, undefined);
  await advance(3 * POLL_MS); assert.equal(s.calls.length, 1);
  await set({ DownloadsUseNativeTab: true });
  assert.deepEqual(s.shown(), ['4']);
  s.h.JE.requestsTabBadge.refresh(); await settle();
  assert.equal(s.calls.length, 3);
});

test('another page\'s tab with the same number gets no badge; the header link keeps its own', async t => {
  const s = start(t, { html: TABS + LINK }); await settle();
  assert.deepEqual(s.shown(), ['4', '4']);
  await s.goTo('#/movies');
  assert.deepEqual(s.shown(), ['4']);
  assert.ok(s.document.querySelector('#je-native-tab-link-requests > .je-requests-tab-badge.je-requests-tab-badge-link'));
  await advance(POLL_MS);
  assert.equal(s.calls.length, 2, 'the link is on every page, so the count goes on');
});

test('the Custom Tabs tab gets the badge too, also when its button is built after the start', async t => {
  const s = start(t, { html: '', config: { DownloadsUseNativeTab: false, DownloadsUseCustomTabs: true } }); await settle();
  assert.equal(s.calls.length, 0);
  s.document.body.insertAdjacentHTML('beforeend', TABS);
  s.tabsChanged(); await settle();
  assert.equal(s.calls.length, 1);
  assert.equal(s.document.querySelector('.je-requests-tab-badge').closest('button').id, 'requests-button');
  // Jellyfin builds the tab bar anew: the new button gets the number without another call.
  const slider = s.document.querySelector('.emby-tabs-slider');
  slider.innerHTML = slider.innerHTML.replace(/<span class="je-requests-tab-badge".*?<\/span>/, '');
  assert.deepEqual(s.shown(), []);
  s.tabsChanged();
  assert.deepEqual(s.shown(), ['4']);
  assert.equal(s.calls.length, 1);
});

test('drawing the same number again changes nothing on the page', async t => {
  const s = start(t, { html: TABS + LINK, config: { DownloadsTabBadgeAccent: true } }); await settle();
  let changes = 0;
  const observer = new s.h.window.MutationObserver(list => { changes += list.length; });
  observer.observe(s.document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  s.tabsChanged(); s.tabsChanged(); await settle();
  observer.disconnect();
  assert.equal(changes, 0);
});

test('someone known to approve is not given up while the server cannot look them up', async t => {
  const s = start(t, { reply: call => call > 1 && call < 7 ? { canApprove: null, count: null } : { canApprove: true, count: call } }); await settle();
  for (let i = 0; i < 5; i++) { await advance(POLL_MS); assert.deepEqual(s.shown(), ['1']); }
  await advance(POLL_MS);
  assert.deepEqual(s.shown(), ['7']);
});

test('someone who may no longer approve loses the number, and nothing more is asked', async t => {
  const s = start(t, { reply: call => call === 1 ? { canApprove: true, count: 4 } : { canApprove: false, count: 0 } }); await settle();
  await advance(POLL_MS);
  assert.deepEqual(s.shown(), []);
  await advance(3 * POLL_MS);
  assert.equal(s.calls.length, 2);
});

test('an answer of another shape counts as not known', async t => {
  const s = start(t, { reply: call => [{ canApprove: true, count: 4 }, { canApprove: true, count: -1 }, { canApprove: true, count: '7' }, 'x', null][call - 1] ?? null }); await settle();
  for (let i = 0; i < 4; i++) { await advance(POLL_MS); assert.deepEqual(s.shown(), ['4']); }
});

test('the style comes with the first badge, and only then', async t => {
  const none = start(t, { reply: () => ({ canApprove: true, count: 0 }) }); await settle();
  assert.equal(none.styles.length, 0);
  const some = start(t); await settle();
  assert.equal(some.styles[0].id, 'je-requests-tab-badge-css');
  assert.match(some.styles[0].css, /je-header-overflowed .*#je-header-launcher::after/, 'the dot on the More button');
});

test('status badge admin switches and accent colour change live without a reload', async t => {
  const { live, change } = liveFixture();
  const s = start(t, {
    live,
    config: { DownloadsTabBadgeEnabled: false, DownloadsStatusBadgeEnabled: false, DownloadsStatusBadgeAccent: false },
    reply: (_call, path) => path.startsWith('/arr/requests/status-changes') ? { tracked: true, count: 3 } : { canApprove: true, count: 4 },
  });
  await settle();
  assert.deepEqual(s.shown(), []);
  assert.equal(s.calls.length, 0);

  const set = async values => { Object.assign(s.h.JE.pluginConfig, values); change({ config: Object.keys(values) }); await settle(); };
  await set({ DownloadsStatusBadgeEnabled: true });
  assert.deepEqual(s.shown(), ['3']);
  assert.equal(s.accented(), false);

  await set({ DownloadsStatusBadgeAccent: true });
  assert.equal(s.accented(), true);
  await set({ DownloadsStatusBadgeAccent: false });
  assert.equal(s.accented(), false);

  // Turning pending count on switches an approver over from updates to pending live; turning it back off returns to updates.
  await set({ DownloadsTabBadgeEnabled: true });
  assert.deepEqual(s.shown(), ['4']);
  await set({ DownloadsTabBadgeEnabled: false });
  assert.deepEqual(s.shown(), ['3']);

  await set({ DownloadsStatusBadgeEnabled: false });
  assert.deepEqual(s.shown(), []);
  const callsWhenOff = s.calls.length;
  await advance(3 * POLL_MS);
  assert.equal(s.calls.length, callsWhenOff);
});

test('the personal request updates switch updates open pages live via JE.live', async t => {
  const { live, change } = liveFixture();
  const settings = { requestsStatusBadgeEnabled: true };
  const s = start(t, {
    live,
    settings,
    config: { DownloadsTabBadgeEnabled: false, DownloadsStatusBadgeEnabled: true },
    reply: () => ({ tracked: true, count: 2 }),
  });
  await settle();
  assert.deepEqual(s.shown(), ['2']);

  settings.requestsStatusBadgeEnabled = false;
  change({ settings: ['requestsStatusBadgeEnabled'] });
  await settle();
  assert.deepEqual(s.shown(), []);
  const callsWhileOff = s.calls.length;
  await advance(3 * POLL_MS);
  assert.equal(s.calls.length, callsWhileOff, 'no polling while user turned updates off');

  settings.requestsStatusBadgeEnabled = true;
  change({ settings: ['requestsStatusBadgeEnabled'] });
  await settle();
  assert.deepEqual(s.shown(), ['2']);
});

test('opening the Requests page clears the updates count in other open tabs for the same user only', async t => {
  const peers = new Set();
  class FakeChannel {
    constructor(name) { this.name = name; this.onmessage = null; peers.add(this); }
    postMessage(data) {
      for (const peer of peers) if (peer !== this && peer.name === this.name) peer.onmessage?.({ data });
    }
    close() { peers.delete(this); }
  }
  const tabA = start(t, {
    config: { DownloadsTabBadgeEnabled: false, DownloadsStatusBadgeEnabled: true },
    globals: { BroadcastChannel: FakeChannel },
    apiClient: { getCurrentUserId: () => 'user-a' },
    reply: (_call, path) => path.endsWith('/seen') ? { tracked: true, count: 0 } : { tracked: true, count: 2 },
  });
  const tabB = start(t, {
    config: { DownloadsTabBadgeEnabled: false, DownloadsStatusBadgeEnabled: true },
    globals: { BroadcastChannel: FakeChannel },
    apiClient: { getCurrentUserId: () => 'user-a' },
    reply: () => ({ tracked: true, count: 2 }),
  });
  const otherUserTab = start(t, {
    config: { DownloadsTabBadgeEnabled: false, DownloadsStatusBadgeEnabled: true },
    globals: { BroadcastChannel: FakeChannel },
    apiClient: { getCurrentUserId: () => 'user-b' },
    reply: () => ({ tracked: true, count: 5 }),
  });
  const approverTab = start(t, {
    config: { DownloadsTabBadgeEnabled: true, DownloadsStatusBadgeEnabled: true },
    globals: { BroadcastChannel: FakeChannel },
    apiClient: { getCurrentUserId: () => 'user-a' },
    reply: (_call, path) => path.startsWith('/arr/requests/status-changes') ? { tracked: true, count: 2 } : { canApprove: true, count: 7 },
  });
  await settle();
  assert.deepEqual(tabA.shown(), ['2']);
  assert.deepEqual(tabB.shown(), ['2']);
  assert.deepEqual(otherUserTab.shown(), ['5']);
  assert.deepEqual(approverTab.shown(), ['7']);

  // Tab A opens the Requests page -> confirms POST /seen -> Tab B clears immediately, other user and approver stay intact.
  tabA.requestsChanged(true);
  await settle();
  assert.deepEqual(tabA.shown(), []);
  assert.deepEqual(tabB.shown(), [], 'other open tab for same user clears without reload');
  assert.deepEqual(otherUserTab.shown(), ['5'], 'another user is unaffected');
  assert.deepEqual(approverTab.shown(), ['7'], 'approver pending count is unaffected');
});

test('switching user drops the previous user\'s updates count, in-flight read and queued seen', async t => {
  const late = deferred();
  const s = start(t, {
    config: { DownloadsTabBadgeEnabled: false, DownloadsStatusBadgeEnabled: true },
    reply: (call, path) => call === 2 ? late.promise : path.endsWith('/seen') ? { tracked: true, count: 0 } : { tracked: true, count: call === 1 ? 3 : 1 },
  });
  await settle();
  assert.deepEqual(s.shown(), ['3']);

  s.requestsChanged(false); await settle();
  s.userChanged();
  assert.deepEqual(s.shown(), []);
  assert.equal(s.calls[1].options.signal.aborted, true);
  late.resolve({ tracked: true, count: 9 });
  await advance(3 * POLL_MS);
  assert.deepEqual(s.shown(), []);
  assert.equal(s.calls.length, 2, 'nothing asked before the next user\'s data loads');

  s.userLoaded(); await settle();
  assert.equal(s.calls.length, 3);
  assert.equal(s.calls[2].path, '/arr/requests/status-changes');
  assert.deepEqual(s.shown(), ['1']);
});

test('hiding a title does not recount before the file is saved; the next poll updates the count', async t => {
  let count = 2;
  const s = start(t, {
    config: { DownloadsTabBadgeEnabled: false, DownloadsStatusBadgeEnabled: true },
    reply: () => ({ tracked: true, count }),
  });
  await settle();
  assert.deepEqual(s.shown(), ['2']);
  count = 1;
  s.h.window.dispatchEvent(new s.h.window.CustomEvent('je-hidden-content-changed'));
  await settle();
  assert.equal(s.calls.length, 1, 'no premature read before hidden-content.json is written');
  await advance(POLL_MS);
  assert.equal(s.calls.length, 2);
  assert.deepEqual(s.shown(), ['1']);
});

test('switching Seerr address during a read cancels it, drops old counts and does not resurrect them on count: null', async t => {
  for (const mode of [
    { name: 'updates', config: { DownloadsTabBadgeEnabled: false, DownloadsStatusBadgeEnabled: true }, first: { tracked: true, count: 3 }, stale: { tracked: true, count: 9 }, next: { tracked: true, count: null } },
    { name: 'pending', config: { DownloadsTabBadgeEnabled: true, DownloadsStatusBadgeEnabled: false }, first: { canApprove: true, count: 4 }, stale: { canApprove: true, count: 8 }, next: { canApprove: true, count: null } },
  ]) {
    const { live, change } = liveFixture();
    const inFlight = deferred();
    const s = start(t, {
      live,
      config: mode.config,
      reply: call => call === 1 ? mode.first : call === 2 ? inFlight.promise : mode.next,
    });
    await settle();
    assert.deepEqual(s.shown(), [String(mode.first.count)], mode.name);

    void s.h.JE.requestsTabBadge.refresh();
    await settle();
    assert.equal(s.calls.length, 2, `${mode.name}: second read in flight`);

    change({ answers: true });
    await settle();
    assert.equal(s.calls[1].options.signal.aborted, true, `${mode.name}: old Seerr read is cancelled`);
    assert.equal(s.calls.length, 3, `${mode.name}: new Seerr is asked immediately`);
    inFlight.resolve(mode.stale);
    await settle();
    assert.deepEqual(s.shown(), [], `${mode.name}: old Seerr count does not return when new Seerr answers count: null`);
  }
});

test('leaving Home while POST /seen is in flight does not cancel the visit', async t => {
  const seenPost = deferred();
  let serverCount = 2;
  const s = start(t, {
    config: { DownloadsTabBadgeEnabled: false, DownloadsStatusBadgeEnabled: true },
    reply: (_call, path) => path.endsWith('/seen') ? seenPost.promise : { tracked: true, count: serverCount },
  });
  await settle();
  assert.deepEqual(s.shown(), ['2']);

  void s.requestsChanged(true);
  await settle();
  const postCall = s.calls.find(c => c.path.endsWith('/seen'));
  assert.ok(postCall, 'POST /seen started');

  await s.goTo('#/details?id=1');
  assert.equal(postCall.options.signal.aborted, false, 'navigation away does not abort POST /seen');

  serverCount = 0;
  seenPost.resolve({ tracked: true, count: 0 });
  await settle();

  await advance(2 * POLL_MS);
  await s.goTo('#/home');
  assert.equal(s.calls.filter(c => c.path.endsWith('/seen')).length, 1);
  assert.deepEqual(s.shown(), []);
});

test('a resize or approver action during POST /seen sends exactly one POST, while a real second visit sends one more', async t => {
  // Requester: off-screen resize and refresh during POST /seen must not queue another POST /seen.
  const firstPost = deferred();
  const requester = start(t, {
    config: { DownloadsTabBadgeEnabled: false, DownloadsStatusBadgeEnabled: true },
    reply: (_call, path) => path.endsWith('/seen') ? firstPost.promise : { tracked: true, count: 2 },
  });
  await settle();
  void requester.requestsChanged(true);
  await settle();
  void requester.requestsChanged(false);
  void requester.h.JE.requestsTabBadge.refresh();
  await settle();
  firstPost.resolve({ tracked: true, count: 0 });
  await settle();
  assert.equal(requester.calls.filter(c => c.path.endsWith('/seen')).length, 1, 'no second POST /seen after resize/refresh');
  assert.deepEqual(requester.shown(), []);

  // Approver with both switches on: decision and off-screen recount during POST /seen send exactly one POST /seen.
  const approverPost = deferred();
  const approver = start(t, {
    config: { DownloadsTabBadgeEnabled: true, DownloadsStatusBadgeEnabled: true },
    reply: (_call, path) => path.endsWith('/seen') ? approverPost.promise : { canApprove: true, count: 3 },
  });
  await settle();
  void approver.requestsChanged(true);
  await settle();
  approver.document.dispatchEvent(new approver.h.window.CustomEvent('je:requests-waiting', { detail: 'decided' }));
  approver.document.dispatchEvent(new approver.h.window.CustomEvent('je:requests-waiting', { detail: 'settled' }));
  void approver.requestsChanged(false);
  await settle();
  approverPost.resolve({ tracked: true, count: 0 });
  await settle();
  assert.equal(approver.calls.filter(c => c.path.endsWith('/seen')).length, 1, 'approver action does not repeat POST /seen');

  // A real new visit (shown: true) while POST /seen is in flight does send one more afterwards.
  const visit1 = deferred();
  let seenCount = 0;
  const revisit = start(t, {
    config: { DownloadsTabBadgeEnabled: false, DownloadsStatusBadgeEnabled: true },
    reply: (_call, path) => {
      if (!path.endsWith('/seen')) return { tracked: true, count: 2 };
      return ++seenCount === 1 ? visit1.promise : { tracked: true, count: 0 };
    },
  });
  await settle();
  void revisit.requestsChanged(true);
  await settle();
  void revisit.requestsChanged(true);
  await settle();
  assert.equal(revisit.calls.filter(c => c.path.endsWith('/seen')).length, 1, 'at most one POST /seen in flight');
  visit1.resolve({ tracked: true, count: 0 });
  await settle();
  assert.equal(revisit.calls.filter(c => c.path.endsWith('/seen')).length, 2, 'second real visit sends one more POST /seen');
});

test('an account switch reads the new account once across live.arrived, user-data-loaded and hidden-content-changed', async t => {
  const { live, change } = liveFixture();
  let count = 3;
  const s = start(t, {
    live,
    config: { DownloadsTabBadgeEnabled: false, DownloadsStatusBadgeEnabled: true },
    reply: () => ({ tracked: true, count }),
  });
  await settle();
  assert.equal(s.calls.length, 1);
  assert.deepEqual(s.shown(), ['3']);

  count = 1;
  s.userChanged();
  change({ user: true, answers: true, settings: ['requestsStatusBadgeEnabled'] });
  s.userLoaded();
  s.h.window.dispatchEvent(new s.h.window.CustomEvent('je-hidden-content-changed'));
  await settle();
  assert.equal(s.calls.length, 2, 'exactly one read for the incoming account');
  assert.deepEqual(s.shown(), ['1']);
});

test('a count that arrives after the window is closed is dropped without an error', async t => {
  const late = deferred(), errors = [];
  const s = start(t, { reply: () => late.promise });
  s.h.window.console.debug = (...args) => { errors.push(args.map(String).join(' ')); };
  await settle();
  assert.equal(s.calls.length, 1);
  s.h.close();
  late.resolve({ canApprove: true, count: 4 });
  await settle();
  assert.deepEqual(errors, []);
});

test('switching the pending counter off during a pending read and visit still lets the user see their own updates afterwards', async t => {
  const { live, change } = liveFixture();
  const pendingRead = deferred();
  const seenPost = deferred();
  let pendingCalls = 0;
  const s = start(t, {
    live,
    config: { DownloadsTabBadgeEnabled: true, DownloadsStatusBadgeEnabled: true },
    reply: (_call, path) => {
      if (path === '/arr/requests/pending-count') return ++pendingCalls === 1 ? { canApprove: true, count: 4 } : pendingRead.promise;
      if (path.endsWith('/seen')) return seenPost.promise;
      return { tracked: true, count: 3 };
    },
  });
  await settle();
  assert.deepEqual(s.shown(), ['4']);

  void s.requestsChanged(true);
  await settle();
  const inFlightPending = s.calls.findLast(c => c.path === '/arr/requests/pending-count');
  const inFlightSeen = s.calls.find(c => c.path.endsWith('/seen'));
  assert.ok(inFlightPending && inFlightSeen, 'both pending GET and POST /seen are in flight');

  s.h.JE.pluginConfig.DownloadsTabBadgeEnabled = false;
  change({ config: ['DownloadsTabBadgeEnabled'] });
  await settle();
  assert.equal(inFlightPending.options.signal.aborted, true, 'in-flight pending GET is aborted when switched off');
  assert.equal(inFlightSeen.options.signal.aborted, false, 'in-flight POST /seen is not aborted');

  pendingRead.resolve({ canApprove: true, count: 4 });
  seenPost.resolve({ tracked: true, count: 0 });
  await settle();

  await advance(POLL_MS);
  assert.deepEqual(s.shown(), ['3'], 'own updates appear after the pending counter was switched off');
});

test('after three unanswered tries, opening the Requests page once Seerr is back records the visit and restarts updates polling without a reload', async t => {
  let up = false;
  let count = 2;
  const s = start(t, {
    config: { DownloadsTabBadgeEnabled: false, DownloadsStatusBadgeEnabled: true },
    reply: (_call, path) => !up ? { tracked: null, count: null }
      : path.endsWith('/seen') ? { tracked: true, count: 0 }
        : { tracked: true, count },
  });
  await settle();
  await advance(POLL_MS);
  await advance(POLL_MS);
  assert.equal(s.calls.length, 3);
  await advance(3 * POLL_MS);
  assert.equal(s.calls.length, 3, 'polling stops after three unanswered tries');
  assert.deepEqual(s.shown(), []);

  up = true;
  s.requestsChanged(true);
  await settle();
  const seenPosts = s.calls.filter(c => c.path === '/arr/requests/status-changes/seen' && c.options?.method === 'POST');
  assert.equal(seenPosts.length, 1, 'opening the page sends one POST /seen once Seerr is back');
  assert.equal(s.calls.length, 4);
  assert.deepEqual(s.shown(), []);

  await advance(POLL_MS);
  assert.equal(s.calls.length, 5);
  assert.equal(s.calls[4].path, '/arr/requests/status-changes');
  assert.deepEqual(s.shown(), ['2'], 'updates count works again on the next poll without a reload');

  // Someone whom the server really ruled out is still never asked again when opening the Requests page.
  const ruledOut = start(t, {
    config: { DownloadsTabBadgeEnabled: false, DownloadsStatusBadgeEnabled: true },
    reply: () => ({ tracked: false, count: 0 }),
  });
  await settle();
  assert.equal(ruledOut.calls.length, 1);
  ruledOut.requestsChanged(true);
  await settle();
  await advance(2 * POLL_MS);
  assert.equal(ruledOut.calls.length, 1, 'a person ruled out by the server is still not asked again');
  assert.deepEqual(ruledOut.shown(), []);
});

test('an approver with both badges recovers the pending count, not own updates, when opening the Requests page after three unanswered tries', async t => {
  let up = false;
  let pendingCount = 4;
  const both = { DownloadsTabBadgeEnabled: true, DownloadsStatusBadgeEnabled: true, DownloadsTabBadgeAccent: true, DownloadsStatusBadgeAccent: false };
  const s = start(t, {
    config: both,
    reply: (_call, path) => {
      if (!up) return path.startsWith('/arr/requests/status-changes') ? { tracked: null, count: null } : { canApprove: null, count: null };
      if (path === '/arr/requests/pending-count') return { canApprove: true, count: pendingCount };
      if (path.endsWith('/seen')) return { tracked: true, count: 0 };
      return { tracked: true, count: 2 };
    },
  });
  await settle();
  await advance(POLL_MS);
  await advance(POLL_MS);
  assert.equal(s.calls.length, 6, 'three unanswered tries for each badge');
  await advance(3 * POLL_MS);
  assert.equal(s.calls.length, 6, 'polling stops after three unanswered tries');
  assert.deepEqual(s.shown(), []);

  up = true;
  s.requestsChanged(true);
  await settle();
  assert.deepEqual(s.shown(), ['4'], 'opening the page recovers the pending count, not own updates');
  assert.equal(s.accented(), true);

  pendingCount = 5;
  await advance(POLL_MS);
  assert.deepEqual(s.shown(), ['5'], 'pending count continues polling without showing own updates');
  assert.equal(s.calls.at(-1).path, '/arr/requests/pending-count');

  // An approver with only the pending badge also resumes polling after recovery.
  let upPendingOnly = false;
  let onlyCount = 3;
  const only = start(t, {
    config: { DownloadsTabBadgeEnabled: true, DownloadsStatusBadgeEnabled: false },
    reply: () => upPendingOnly ? { canApprove: true, count: onlyCount } : { canApprove: null, count: null },
  });
  await settle();
  await advance(POLL_MS);
  await advance(POLL_MS);
  assert.equal(only.calls.length, 3);
  await advance(2 * POLL_MS);
  assert.equal(only.calls.length, 3);
  upPendingOnly = true;
  only.requestsChanged(true);
  await settle();
  assert.deepEqual(only.shown(), ['3']);
  onlyCount = 6;
  await advance(POLL_MS);
  assert.deepEqual(only.shown(), ['6'], 'pending-only polling resumes after opening the Requests page');

  // Someone ruled out by the server for both badges is still never asked again when opening the Requests page.
  const ruledOut = start(t, {
    config: both,
    reply: (_call, path) => path.startsWith('/arr/requests/status-changes') ? { tracked: false, count: 0 } : { canApprove: false, count: 0 },
  });
  await settle();
  assert.equal(ruledOut.calls.length, 2);
  ruledOut.requestsChanged(true);
  await settle();
  await advance(2 * POLL_MS);
  assert.equal(ruledOut.calls.length, 2, 'a user ruled out for both counts is never asked again');
  assert.deepEqual(ruledOut.shown(), []);
});
