import test from 'node:test';
import assert from 'node:assert/strict';
import { bootLoader, TAB_MODULES, defines, until } from '../helpers/loader-harness.mjs';
import { bootstrapFixture, contractValue, USER_A, USER_B } from '../contracts/fixtures.mjs';

// JE.live (docs/rewrite/live.md; client/src/bootstrap/loader/live*.ts, page-update.ts, client/src/core/live.ts): an open
// page takes over what an administrator, another device or another user changed, and an updated plugin, with no reload
// that anybody notices. The real loader runs against a server whose answer the test changes.

const GROUPS = [{ id: 'letterboxd', modules: ['elsewhere/letterboxd.js'] }, { id: 'spoiler-guard', modules: ['spoiler/guard.js'] }];
const wait = ms => new Promise(resolve => { setTimeout(resolve, ms); });

/** The messages of jellyfin-web 12's client, as its SDK gives them out, and the state of its one socket. */
function jellyfinSocket() {
  const heard = new Map(), watching = [], webSocket = { socket: { readyState: 1 }, onStatusChange(callback) { watching.push(callback); } };
  const client = { _sdk: {}, subscribe(types, callback) { this._sdk.webSocket ??= webSocket; for (const type of types) heard.set(type, [...heard.get(type) ?? [], callback]); return () => {}; } };
  return {
    client, say(MessageType, Data) { for (const callback of heard.get(MessageType) ?? []) callback({ MessageType, Data }); },
    close() { webSocket.socket = undefined; for (const callback of watching) callback('disconnected'); }, open() { webSocket.socket = { readyState: 1 }; for (const callback of watching) callback(1); }
  };
}
/** A page whose server state is `server`: change it, then `push()` or one of the other occasions. */
async function open(t, { publicConfig = {}, settings = {}, documents = {}, modules = {}, prefetched, counted = 0, opened, ...options } = {}) {
  const server = { config: 0, user: counted, answers: 0, build: '1.2.3-build123', publicConfig, privateConfig: null, settings, revision: 'r0', documents, asked: [] };
  const stamp = () => `${server.build},start.${server.config},start.${server.user}`;
  let page;
  const socket = jellyfinSocket();
  const answer = () => bootstrapFixture({
    UserId: page?.ids[page.user] ?? USER_A, PublicConfig: { ...server.publicConfig }, PrivateConfig: server.privateConfig, Live: { Stamp: stamp(), Answers: `start.${server.answers}` }, ...(prefetched && { Prefetched: prefetched }),
    UserSettings: { Settings: { IsAdmin: options.admin === true, ...server.settings }, SettingsRevision: server.revision, ...server.documents },
    ComponentScripts: options.manifest ?? [...TAB_MODULES, 'elsewhere/letterboxd.js', 'spoiler/guard.js'], ComponentGroups: (options.groups ?? GROUPS).map(group => ({ after: [], ...group }))
  });
  page = bootLoader(t, {
    manifest: [...TAB_MODULES, 'elsewhere/letterboxd.js', 'spoiler/guard.js'], groups: GROUPS, real: TAB_MODULES, modules, apiClient: socket.client, ...options,
    ajax(path, request) {
      const name = path.replace('/JellyfinEnhanced/', '');
      server.asked.push(request.type === 'GET' ? name : `${request.type} ${name}`);
      if (name === 'bootstrap') return server.hold ? server.hold.then(given => given ?? answer()) : answer();
      if (name === 'live') return server.live ? server.live() : stamp();
      if (name === '/System/Info/Public') return server.info();
      if (request.type === 'POST') return server.save?.(request) ?? {};
      throw new Error(`Unexpected endpoint ${path}`);
    }
  });
  opened?.(page, server, socket);
  await page.booted();
  await wait(2000);
  server.asked.length = 0;
  return Object.assign(page, {
    server, stamp, answer,
    push: (text = stamp()) => socket.say('KeepAlive', { JeLive: text }), socket,
    /** An administrator saved these settings. */
    admin(changes) { Object.assign(server.publicConfig, changes); server.config++; },
  });
}
const plain = value => JSON.parse(JSON.stringify(value));
/** Declares a feature and records what it is told. */
function follow(page, feature) {
  const told = [];
  page.plugin.live.feature({ apply(change) { told.push({ config: [...change.config].sort(), settings: [...change.settings].sort(), documents: [...change.documents].sort(), answers: change.answers, user: change.user }); }, ...feature });
  return told;
}

test('a setting the administrator saves reaches the open page: the same objects hold it, and only the features concerned are told', async t => {
  const page = await open(t, { publicConfig: { ToastDuration: 1000, ShowAwards: false } });
  const config = page.plugin.pluginConfig;
  const awards = follow(page, { name: 'awards', config: ['ShowAwards'] });
  const calendar = follow(page, { name: 'calendar', config: ['Calendar*'] });

  page.admin({ ShowAwards: true });
  page.push();
  await wait(2000);
  assert.equal(page.plugin.pluginConfig, config, 'modules hold this object');
  assert.equal(config.ShowAwards, true);
  assert.deepEqual(awards, [{ config: ['ShowAwards'], settings: [], documents: [], answers: false, user: false }]);
  assert.deepEqual(calendar, []);
  assert.deepEqual(page.server.asked, ['bootstrap'], 'one request, and only after the push');

  page.admin({ ShowAwards: false, CalendarTimeFormat: '24' });
  page.push();
  await wait(2000);
  assert.equal(config.ShowAwards, false);
  assert.equal(awards.length, 2);
  assert.deepEqual(calendar.map(change => change.config), [['CalendarTimeFormat']], 'only what it follows');
});

test('a page that nothing changed for asks for nothing, for hours, while Jellyfin reaches it', async t => {
  const page = await open(t);
  await wait(6 * 3600_000);
  assert.deepEqual(page.server.asked, []);
});

test('a page no socket reaches looks every minute, and at once when it is shown again or goes on to another page', async t => {
  const page = await open(t, { publicConfig: { ShowAwards: false } });
  page.socket.close();
  page.admin({ ShowAwards: true });
  await wait(64_000);
  assert.equal(page.plugin.pluginConfig.ShowAwards, true);

  await wait(11_000);
  page.admin({ ShowAwards: false });
  page.server.asked.length = 0;
  await page.navigate('#/movies');
  await wait(2000);
  assert.equal(page.plugin.pluginConfig.ShowAwards, false);
  assert.deepEqual(page.server.asked, ['live', 'bootstrap']);
});

test('a connection that comes back is a reason to look: what was said meanwhile was not heard', async t => {
  const page = await open(t, { publicConfig: { ShowAwards: false } });
  page.admin({ ShowAwards: true });
  page.socket.close();
  page.socket.open();
  await wait(2000);
  assert.equal(page.plugin.pluginConfig.ShowAwards, true);
});

test('what an answer said while the page was looking is not lost when the look itself had been answered before the change', async t => {
  const page = await open(t, { publicConfig: { ShowAwards: false } });
  let answered;
  page.server.live = () => new Promise(resolve => { answered = resolve; });
  page.socket.close();
  page.socket.open();
  await wait(100);
  const before = page.stamp();
  page.admin({ ShowAwards: true });
  page.plugin.live.seen(page.stamp());
  page.server.live = null;
  answered(before);
  await wait(2000);
  assert.equal(page.plugin.pluginConfig.ShowAwards, true);
  assert.deepEqual(page.server.asked, ['live', 'live', 'bootstrap'], 'one more look, not one after another');
});

test('a look that fails is made again with a growing pause: a server that starts takes connections before it answers', async t => {
  const page = await open(t, { publicConfig: { ShowAwards: false } });
  page.server.live = () => { throw Object.assign(new Error('starting'), { status: 503 }); };
  page.admin({ ShowAwards: true });
  page.socket.close(); page.socket.open();
  await wait(20_000);
  assert.deepEqual(page.server.asked, ['live', 'live', 'live'], 'after 5 and 15 s');
  page.server.live = undefined;
  await wait(20_000);
  assert.equal(page.plugin.pluginConfig.ShowAwards, true);
});

test('a stamp that comes late, or a broken one, changes nothing', async t => {
  const page = await open(t);
  page.admin({ ShowAwards: true });
  const late = page.stamp();
  page.admin({ ShowAwards: false });
  page.push();
  await wait(2000);
  page.server.asked.length = 0;
  for (const text of [late, '', 'a,b', null, 7, 'a,b,c,d']) page.push(text);
  await wait(5000);
  assert.deepEqual(page.server.asked, []);
});

test('a stamp meant for the user before, with higher counts, costs one answer and no more', async t => {
  const page = await open(t);
  page.push(`${page.server.build},start.0,start.40`);
  await wait(60_000);
  assert.deepEqual(page.server.asked, ['bootstrap']);
  page.server.user++;
  page.push();
  await wait(2000);
  assert.deepEqual(page.server.asked, ['bootstrap', 'bootstrap'], 'the own changes are still heard');
});

test('the tabs of a browser tell each other what Jellyfin told one of them; the own data of another user is not this one\'s', async t => {
  let channel;
  const page = await open(t, { publicConfig: { ShowAwards: false }, beforeLoader: window => {
    window.BroadcastChannel = class { constructor(name) { channel = this; this.name = name; this.sent = []; } postMessage(message) { this.sent.push(plain(message)); } };
  } });
  page.admin({ ShowAwards: true });
  page.push();
  await wait(2000);
  const session = `http://jellyfin.test/|${USER_A}`;
  assert.deepEqual(channel.sent, [{ session, stamp: page.stamp() }]);

  page.admin({ ShowAwards: false });
  channel.onmessage({ data: { session, stamp: page.stamp() } });
  await wait(2000);
  assert.equal(page.plugin.pluginConfig.ShowAwards, false, 'heard from the other tab');
  assert.equal(channel.sent.length, 1, 'and not told back to it');

  page.server.asked.length = 0;
  for (const data of [{ session: `http://jellyfin.test/|${USER_B}`, stamp: `${page.server.build},start.2,start.9` }, null, { stamp: 5 }]) channel.onmessage({ data });
  await wait(2000);
  assert.deepEqual(page.server.asked, []);
});

test('privacy goes first and in the same task: nothing is painted between a stricter setting and what it hides', async t => {
  const page = await open(t, { publicConfig: { SpoilerBlurEnabled: false, ShowAwards: false } });
  const order = [];
  page.plugin.live.feature({ name: 'later', config: ['ShowAwards'], apply() { order.push('awards'); } });
  page.plugin.live.feature({ name: 'guard', config: ['SpoilerBlur*'], first: true, apply() { order.push('guard'); } });
  Object.defineProperty(page.plugin.pluginConfig, 'SpoilerBlurEnabled', { configurable: true, enumerable: true, get: () => page.held, set(value) { page.held = value; order.push('set'); queueMicrotask(() => order.push('the task is over')); } });
  page.admin({ SpoilerBlurEnabled: true, ShowAwards: true });
  page.push();
  await wait(2000);
  assert.deepEqual(order.slice(0, 3), ['set', 'guard', 'the task is over']);
  assert.ok(order.includes('awards'));
});

test('a feature that is in use is told when it is not any more, once, with everything that changed meanwhile', async t => {
  const page = await open(t);
  let busy = true;
  const told = follow(page, { name: 'panel', config: ['ShowAwards', 'ToastDuration'], busy: () => busy });
  page.admin({ ShowAwards: true });
  page.push();
  await wait(2000);
  page.admin({ ToastDuration: 9 });
  page.push();
  await wait(5000);
  assert.deepEqual(told, []);
  busy = false;
  await wait(4000);
  assert.deepEqual(told.map(change => change.config), [['ShowAwards', 'ToastDuration']]);
});

test('a feature that fails does not keep the others from hearing', async t => {
  const page = await open(t, { expectedConsoleErrors: ['broken could not take over a change'] });
  page.plugin.live.feature({ name: 'broken', config: ['ShowAwards'], apply() { throw new Error('no'); } });
  const told = follow(page, { name: 'next', config: ['ShowAwards'] });
  page.admin({ ShowAwards: true });
  page.push();
  await wait(2000);
  assert.equal(told.length, 1);
});

test('a feature that is on for the first time loads its code and starts; one that ran before is not started twice', async t => {
  const page = await open(t, { url: 'http://jellyfin.test/web/index.html#/details?id=1', publicConfig: { LetterboxdEnabled: false }, modules: { 'elsewhere/letterboxd.js': defines('initializeLetterboxdLinksScript') } });
  assert.deepEqual(page.log.filter(entry => entry.includes('etterboxd')), []);
  page.admin({ LetterboxdEnabled: true });
  page.push();
  await until(() => page.log.includes('init:initializeLetterboxdLinksScript') || null, 'it never started');
  page.admin({ LetterboxdEnabled: false });
  page.push();
  await wait(3000);
  page.admin({ LetterboxdEnabled: true });
  page.push();
  await wait(3000);
  assert.equal(page.log.filter(entry => entry === 'init:initializeLetterboxdLinksScript').length, 1, 'from then on JE.live tells it');
});

test('a Home tab comes and goes with its setting', async t => {
  const page = await open(t, { publicConfig: { ActivityFeedEnabled: true, ActivityFeedUseNativeTab: false } });
  const removed = [];
  const unregister = page.plugin.nativeTabs.unregister;
  page.plugin.nativeTabs.unregister = id => { removed.push(id); unregister(id); };
  page.admin({ ActivityFeedUseNativeTab: true });
  page.push();
  await wait(2000);
  assert.ok(page.log.includes('tab:activity'));
  page.admin({ ActivityFeedUseNativeTab: false });
  page.push();
  await wait(2000);
  assert.deepEqual(removed, ['activity']);
});

test('a setting pages are not told changed: what they asked for is dropped, and features that show it hear so', async t => {
  const page = await open(t);
  let cleared = 0;
  page.plugin.core.api = { manager: { clearCache() { cleared++; } } };
  const told = follow(page, { name: 'calendar', answers: true });
  page.server.answers++;
  page.server.config++;
  page.push();
  await wait(2000);
  assert.deepEqual(told.map(change => [change.config, change.answers]), [[[], true]]);
  assert.equal(cleared, 1);
});

test('an answer the start of the page brought along, and nobody has taken yet, is not handed out after a change', async t => {
  const page = await open(t, { prefetched: { SeerrUserStatus: { active: false, userFound: false, reason: 'disabled' }, SeerrStatus: { active: true } } });
  assert.equal(page.plugin.takePrefetched('SeerrStatus').active, true);
  page.admin({ LetterboxdEnabled: true });
  page.push();
  await wait(2000);
  assert.equal(page.plugin.takePrefetched('SeerrUserStatus'), undefined);
});

test('what the user changed on another device arrives, in the object a waiting save holds', async t => {
  const page = await open(t, { settings: { RandomButtonEnabled: true } });
  const held = page.plugin.currentSettings;
  const told = follow(page, { name: 'random-button', settings: ['randomButtonEnabled'] });
  page.server.settings = { RandomButtonEnabled: false };
  page.server.revision = 'r1';
  page.server.user++;
  page.push();
  await wait(100);
  assert.equal(page.plugin.currentSettings, held);
  assert.equal(held.randomButtonEnabled, false);
  assert.equal(page.plugin.userConfig.settingsRevision, 'r1', 'the next save from here goes on top of it');
  assert.deepEqual(told.map(change => change.settings), [['randomButtonEnabled']]);
});

test('a value somebody is changing here right now is not taken back by what arrives, and is saved on top of it', async t => {
  const page = await open(t, { settings: { PauseScreenDelaySeconds: 5, RandomButtonEnabled: true } });
  const settings = page.plugin.currentSettings;
  const told = follow(page, { name: 'player', settings: ['pauseScreenDelaySeconds', 'randomButtonEnabled'] });
  const saved = [];
  page.server.save = request => { saved.push(JSON.parse(request.data)); return { Revision: 'r2' }; };
  settings.pauseScreenDelaySeconds = 12;
  page.server.settings = { PauseScreenDelaySeconds: 7, RandomButtonEnabled: false };
  page.server.revision = 'r1';
  page.server.user++;
  page.push();
  await wait(100);
  assert.equal(settings.pauseScreenDelaySeconds, 12, 'the slider stays under the finger');
  assert.equal(settings.randomButtonEnabled, false);
  assert.deepEqual(told.map(change => change.settings), [['randomButtonEnabled']]);
  await page.plugin.saveUserSettings('settings.json', settings);
  assert.deepEqual(saved.map(body => [body.Revision, body.Settings.PauseScreenDelaySeconds, body.Settings.RandomButtonEnabled]), [['r1', 12, false]]);

  // Saved: from now on another device's value counts again.
  page.server.settings = { PauseScreenDelaySeconds: 9, RandomButtonEnabled: false };
  page.server.revision = 'r3';
  page.server.user++;
  page.push();
  await wait(2000);
  assert.equal(settings.pauseScreenDelaySeconds, 9);
});

test('an administrator\'s default reaches the settings a user has no value of their own for', async t => {
  const page = await open(t, { publicConfig: { ShowFrameRateTag: false }, settings: { ShowFrameRateTag: null } });
  const told = follow(page, { name: 'quality', settings: ['showFrameRateTag'] });
  page.admin({ ShowFrameRateTag: true });
  page.push();
  await wait(2000);
  assert.equal(page.plugin.currentSettings.showFrameRateTag, true);
  assert.equal(page.plugin.isSettingInherited(page.plugin.currentSettings, 'showFrameRateTag'), true, 'and still follows');
  assert.equal(told.length, 1);
});

test('the administrator\'s default reaches a setting the user leaves to the administrator: the real settings show it, and it is told', async t => {
  // Null is how such a setting is stored; its value is worked out from the configuration as the settings are read.
  const page = await open(t, { publicConfig: { QualityHideSdr: false }, settings: { QualityHideSdr: null, QualityTagsEnabled: true } });
  const settings = page.plugin.currentSettings, told = follow(page, { name: 'quality-tags', settings: ['qualityHideSdr', 'qualityTagsEnabled'] });
  assert.equal(settings.qualityHideSdr, false);
  for (const value of [true, false]) {
    page.admin({ QualityHideSdr: value });
    page.push();
    await wait(2000);
    assert.equal(page.plugin.currentSettings, settings, 'modules hold this object');
    assert.equal(settings.qualityHideSdr, value);
    assert.equal(page.plugin.isSettingInherited(settings, 'qualityHideSdr'), true, 'it still follows');
    assert.deepEqual(told.splice(0), [{ config: [], settings: ['qualityHideSdr'], documents: [], answers: false, user: false }]);
  }
});

test('settings put in place outside the loader are told to the features that follow them, and to no other', async t => {
  const page = await open(t);
  const told = follow(page, { name: 'player', settings: ['auto*'] }), other = follow(page, { name: 'other', settings: ['randomButtonEnabled'], config: ['ShowAwards'], documents: ['shortcuts'] });
  page.plugin.live.changed(new Set(['autoPauseEnabled', 'pauseScreenEnabled']));
  await wait(100);
  assert.deepEqual(told, [{ config: [], settings: ['autoPauseEnabled'], documents: [], answers: false, user: false }]);
  assert.deepEqual(other, []);
  assert.deepEqual(page.server.asked, []);
});

test('an answer from before a save made here is not taken: it would undo the change on screen', async t => {
  const page = await open(t, { settings: { RandomButtonEnabled: true } });
  let answered;
  page.server.hold = new Promise(resolve => { answered = resolve; });
  page.server.user++;
  page.push();
  await wait(100);
  let stored;
  page.plugin.currentSettings.randomButtonEnabled = false;
  const save = page.plugin.live.wrote(new Promise(resolve => { stored = resolve; }));
  answered();
  await wait(100);
  assert.equal(page.plugin.currentSettings.randomButtonEnabled, false, 'the old answer was left aside');
  page.server.settings = { RandomButtonEnabled: false };
  page.server.revision = 'r1';
  page.server.user++;
  stored();
  await save;
  await wait(2000);
  assert.equal(page.plugin.currentSettings.randomButtonEnabled, false);
  assert.equal(page.plugin.userConfig.settingsRevision, 'r1');
});

/** The page saves its hidden list; `others` are changes that come with it. The server's push is faster than its answer. */
async function saveHidden(page, { others = 0, stamp } = {}) {
  await page.plugin.live.wrote((async () => {
    page.server.user += 1 + others;
    page.push();
    await wait(50);
    page.plugin.live.saved({ document: 'hiddenContent', written: { items: { film: { itemId: 'film' } }, settings: {} }, onlyHides: true, stamp: stamp === undefined ? page.stamp() : stamp });
  })());
  await wait(2000);
}

test('what the page saved itself is not asked for: its own answer says that nothing else happened', async t => {
  const page = await open(t, { documents: { HiddenContent: contractValue('UserHiddenContent', {}) } });
  const told = follow(page, { name: 'hidden', documents: ['hiddenContent'] });
  await saveHidden(page);
  await saveHidden(page);
  assert.deepEqual([page.server.asked, told], [[], []]);
  assert.equal(await page.plugin.live.unchanged('hiddenContent'), true);
  assert.deepEqual(page.server.asked.splice(0), ['live']);

  page.server.user++;
  assert.equal(await page.plugin.live.unchanged('hiddenContent'), false, 'another device');
  await wait(2000);
  assert.deepEqual(page.server.asked.splice(0), ['live', 'bootstrap']);
  assert.equal(await page.plugin.live.unchanged('hiddenContent'), true);
  assert.equal(page.plugin.live.stamp(), page.stamp(), 'what the next save says it was made from');
  page.server.asked.length = 0;

  await saveHidden(page, { others: 1 });
  assert.deepEqual(page.server.asked.splice(0), ['bootstrap'], 'something else happened as well');
  await saveHidden(page, { stamp: null });
  assert.deepEqual(page.server.asked.splice(0), ['bootstrap'], 'an answer that does not say');
  page.admin({ ShowAwards: true });
  await saveHidden(page);
  assert.deepEqual(page.server.asked.splice(0), ['bootstrap'], 'the administrator, at the same time');
});

test('a setting saved here is not asked for again; what else happened, or what the server put right, is', async t => {
  const page = await open(t, { settings: { PauseScreenDelaySeconds: 5 } });
  const settings = page.plugin.currentSettings, told = follow(page, { name: 'player', settings: ['pauseScreenDelaySeconds'] });
  /** `more`: changes the server counts besides this save. `stored`: what it makes of the value. The push is faster than the answer. */
  const save = async (seconds, { more = 0, stored = seconds, says = true } = {}) => {
    page.server.save = () => {
      page.server.user += 1 + more;
      page.server.settings = { PauseScreenDelaySeconds: stored };
      const Revision = page.server.revision = `r${page.server.user}`, stamp = page.stamp();
      page.push();
      return says ? { headers: { get: name => name === 'X-JE-Live' ? stamp : null }, json: async () => ({ Revision }) } : { Revision };
    };
    settings.pauseScreenDelaySeconds = seconds;
    await page.plugin.saveUserSettings('settings.json', settings);
    await wait(2000);
    return page.server.asked.splice(0).filter(name => !name.startsWith('POST'));
  };
  assert.deepEqual([await save(6), await save(7), await save(8)], [[], [], []]);
  assert.equal(page.plugin.userConfig.settingsRevision, 'r3', 'the next save goes on top of it');
  assert.deepEqual(await save(9, { more: 1 }), ['bootstrap'], 'another device saved something else');
  assert.deepEqual(await save(9000, { more: 1, stored: 60 }), ['bootstrap'], 'the server stored another value than it was sent');
  assert.equal(settings.pauseScreenDelaySeconds, 60);
  assert.deepEqual(told.splice(0).map(change => change.settings), [['pauseScreenDelaySeconds']]);
  assert.deepEqual(await save(10, { says: false }), ['bootstrap'], 'an answer that does not say');
  assert.deepEqual(await save(11), []);

  page.server.settings = { PauseScreenDelaySeconds: 12 };
  page.server.revision = 'other';
  page.server.user++;
  page.push();
  await wait(2000);
  assert.equal(settings.pauseScreenDelaySeconds, 12, 'and what another device saves later still arrives');
});

test('after a save of its own the page has the settings as a fresh one would load them', async t => {
  const page = await open(t, { settings: { SelectedStylePresetIndex: 0, ShowFrameRateTag: null }, publicConfig: { ShowFrameRateTag: false } });
  const { plugin } = page, settings = plugin.currentSettings, told = follow(page, { name: 'player', settings: ['customSubtitleTextColor', 'customSubtitleBgColor'] });
  page.server.save = request => {
    page.server.user++;
    page.server.settings = JSON.parse(request.data).Settings;
    const stamp = page.stamp(), Revision = page.server.revision = `r${page.server.user}`;
    return { headers: { get: () => stamp }, json: async () => ({ Revision }) };
  };
  settings.selectedStylePresetIndex = 2;
  const saving = plugin.saveUserSettings('settings.json', settings);
  settings.pauseScreenDelaySeconds = 44;
  await saving;
  await wait(2000);
  assert.deepEqual(page.server.asked.filter(name => name === 'bootstrap'), []);
  assert.equal(plugin.currentSettings, settings, 'modules hold this object');
  assert.equal(settings.pauseScreenDelaySeconds, 44, 'changed while the save was on its way');
  assert.equal(plugin.userConfig.settings.selectedStylePresetIndex, 2, 'what is loaded from now on has it');
  assert.equal(plugin.userConfig.settings.isAdmin, false);
  assert.equal(plugin.isSettingInherited(settings, 'showFrameRateTag'), true, 'still the administrator\'s');
  const fresh = plain({ ...plugin.loadSettings(), pauseScreenDelaySeconds: 44 });
  assert.deepEqual(plain(settings), fresh);
  assert.notEqual(fresh.customSubtitleTextColor + fresh.customSubtitleBgColor, '#FFFFFFFF#00000000', 'the colours of the style');
  assert.equal(told.length, 1, 'and the player is told of them');
});

test('a list the server could not read this time is not taken for the one it has', async t => {
  const page = await open(t, { documents: { HiddenContent: contractValue('UserHiddenContent', {}) } });
  assert.equal(await page.plugin.live.unchanged('hiddenContent'), true);
  page.server.documents = { HiddenContent: null };
  page.server.user++;
  page.push();
  await wait(2000);
  assert.equal(await page.plugin.live.unchanged('hiddenContent'), false);
});

test('a server that does not answer is asked again with a growing pause, and the page stays as it is', async t => {
  const page = await open(t, { publicConfig: { ShowAwards: false } });
  page.server.hold = Promise.reject(new Error('away'));
  page.server.hold.catch(() => {});
  page.admin({ ShowAwards: true });
  page.push();
  await wait(60_000);
  const asked = page.server.asked.filter(name => name === 'bootstrap').length;
  assert.ok(asked >= 3 && asked <= 5, `asked ${asked} times in a minute`);
  assert.equal(page.plugin.pluginConfig.ShowAwards, false);
  page.server.hold = null;
  await wait(61_000);
  assert.equal(page.plugin.pluginConfig.ShowAwards, true);
});

test('a server that went back to a version without this, or runs without the plugin, is another build: the page goes with the next page change', async t => {
  const page = await open(t);
  // jsdom reports a page that loads itself again as an error. A request made for it would be one, too: that version would
  // answer this page's address of plugin.js with its own file, which the browser keeps under it for good.
  const loads = () => page.errors.splice(0).map(error => (/not implemented: navigation/i.test(error.message) ? 'loads' : error.message));
  const says = status => () => { throw Object.assign(new Error(String(status)), { status }); };
  page.server.live = says(503);
  page.socket.close(); page.socket.open();
  await page.navigate('#/movies');
  await wait(4000);
  assert.deepEqual([page.server.asked, page.window.sessionStorage.getItem('je-live-build')], [['live'], null], 'a server that starts says nothing about its version');
  page.server.live = says(404);
  page.server.info = says(404);
  await wait(3600_000);
  await page.navigate('#/home');
  assert.equal(page.window.sessionStorage.getItem('je-live-build'), null, 'a proxy that answers for a Jellyfin that is away says nothing about it either');
  assert.deepEqual(loads(), []);
  await page.navigate('#/movies');
  page.server.info = () => ({ Version: '12.4.0' });
  page.server.asked.length = 0;
  await wait(120_000);
  assert.deepEqual(page.server.asked, ['live', '/System/Info/Public', 'live'], 'it is asked again by itself, until Jellyfin answers');
  await page.plugin.loader.ensure(['letterboxd']);
  assert.match(page.requests.at(-1).url, /g=letterboxd&v=1\.2\.3-build123-other$/, 'its files are not kept under the addresses of this build');
  assert.deepEqual(loads(), []);
  await page.navigate('#/home');
  assert.equal(page.window.sessionStorage.getItem('je-live-build'), 'none');
  assert.deepEqual(loads(), ['loads']);
});

test('an updated plugin does not load the page again while a press is still on its way to the server', async t => {
  const page = await open(t);
  const loadsFor = () => page.window.sessionStorage.getItem('je-live-build');
  let busy = true;
  page.plugin.core.answerFirst = { busy: () => busy };
  page.push('2.0.0-build456,start.0,start.0');
  await page.navigate('#/movies');
  await wait(20_000);
  assert.equal(loadsFor(), null);
  assert.deepEqual(page.errors, []);
  busy = false;
  await page.navigate('#/home');
  assert.equal(loadsFor(), '2.0.0-build456');
  await wait(20_000);
  // jsdom reports a page that loads itself again as an error. (The script it asks for anew first is not there: it goes all the same.)
  assert.match(page.errors.splice(0).at(-1).message, /not implemented: navigation/i);
});

test('an account made an administrator, and one that is none any more, is what it is now, although Jellyfin keeps its record', async t => {
  let admin = false, reads = 0;
  const page = await open(t);
  const api = page.window.ApiClient;
  // As jellyfin-web 12's client does: the first answer is kept until the sign-in changes.
  api.getCurrentUser = async () => api._currentUser ??= (reads++, { Id: page.ids[page.user], Policy: { IsAdministrator: admin } });
  await api.getCurrentUser();
  const rights = async now => {
    admin = now;
    page.server.settings = { IsAdmin: now };
    page.server.privateConfig = now ? { SonarrUrl: 'http://sonarr' } : null;
    page.server.user++;
    page.push();
    await wait(2000);
  };
  await rights(true);
  assert.equal(page.plugin.pluginConfig.SonarrUrl, 'http://sonarr');
  assert.equal(page.plugin.currentSettings.isAdmin, true);
  await rights(false);
  assert.equal('SonarrUrl' in page.plugin.pluginConfig, false);
  assert.equal(page.plugin.currentSettings.isAdmin, false);
  assert.equal(reads, 3, 'asked again only when the two disagree');
  page.admin({ ShowAwards: true });
  page.push();
  await wait(2000);
  assert.equal(reads, 3);
});

test('a document the server could not read this time stays as the page has it', async t => {
  const shortcut = { Name: 'GoToHome', Key: 'Shift+H', Label: 'Home', Category: 'Global' };
  const bookmark = contractValue('BookmarkItem', { ItemId: 'film', Name: 'Film', Label: 'Here', Timestamp: 60 });
  const documents = { Shortcuts: { Shortcuts: [shortcut] }, Elsewhere: { Region: 'NZ' }, BookmarkSnapshot: { Revision: 'b1', Document: JSON.stringify({ Bookmarks: { one: bookmark } }) } };
  const page = await open(t, { documents, publicConfig: { ShowAwards: false } });
  const { userConfig } = page.plugin, held = plain({ ...userConfig, bookmarkBinding: null });
  const told = follow(page, { name: 'documents', documents: ['shortcuts', 'bookmark', 'elsewhere'], config: ['ShowAwards'] });
  Object.assign(page.server.documents, { Shortcuts: null, Elsewhere: null, BookmarkSnapshot: null });
  page.admin({ ShowAwards: true });
  page.push();
  await wait(2000);
  assert.equal(page.plugin.pluginConfig.ShowAwards, true);
  assert.deepEqual(plain({ ...userConfig, bookmarkBinding: null }), held);
  assert.deepEqual([held.bookmarkRevision, held.elsewhere.Region, Object.keys(held.bookmark.bookmarks).length, held.shortcuts.Shortcuts.length], ['b1', 'NZ', 1, 1]);
  assert.deepEqual(told.map(change => change.documents), [[]]);
});

test('whoever shows bookmarks hears of those another device saved, once, and with them in place', async t => {
  const snapshot = (Revision, ...ids) => ({ Revision, Document: JSON.stringify({ Bookmarks: Object.fromEntries(ids.map(id => [id, contractValue('BookmarkItem', { ItemId: id, Name: id, Timestamp: 60 })])) }) });
  const page = await open(t, { documents: { BookmarkSnapshot: snapshot('b1', 'one') }, publicConfig: { ShowAwards: false } }), heard = [];
  page.window.document.addEventListener('je-bookmarks-updated', event => heard.push([event.detail.reason, ...Object.keys(page.plugin.userConfig.bookmark.bookmarks)]));
  page.admin({ ShowAwards: true }); page.push(); await wait(2000);
  assert.deepEqual(heard, [], 'something else changed');
  page.server.documents.BookmarkSnapshot = snapshot('b2', 'one', 'phone'); page.admin({ ShowAwards: false }); page.push(); await wait(2000);
  assert.deepEqual(heard, [['elsewhere', 'one', 'phone']]);
});

test('what changes while a switch of users is loading is taken over after it', async t => {
  const page = await open(t, { publicConfig: { ShowAwards: false } });
  let give;
  page.server.hold = new Promise(resolve => { give = resolve; });
  page.switchUser('user-b');
  await until(() => page.server.asked.includes('bootstrap') || null, 'the switch asked for nothing');
  // Its answer was made before the administrator saved, and is still on its way.
  const before = page.answer();
  page.admin({ ShowAwards: true });
  page.push();
  give(before);
  page.server.hold = null;
  await wait(4000);
  assert.equal(page.plugin.pluginConfig.ShowAwards, true);
  assert.deepEqual(page.server.asked.filter(name => name === 'bootstrap').length, 2, 'the switch, and once more after it');
});

test('a change of the user who comes, during the switch, is not lost when the user before had counted further', async t => {
  const page = await open(t, { counted: 9, settings: { RandomButtonEnabled: true } });
  let give;
  page.server.hold = new Promise(resolve => { give = resolve; });
  page.server.user = 3;
  page.switchUser('user-b');
  await until(() => page.server.asked.includes('bootstrap') || null, 'the switch asked for nothing');
  const before = structuredClone(page.answer());
  // On this user's phone, while the answer is on its way.
  page.server.settings = { RandomButtonEnabled: false };
  page.server.user = 4;
  page.push();
  give(before);
  page.server.hold = null;
  await wait(4000);
  assert.equal(page.plugin.currentSettings.randomButtonEnabled, false);
  assert.equal(page.server.asked.filter(name => name === 'bootstrap').length, 2, 'the switch, and once more after it');
});

test('what Jellyfin says while the page starts is taken over once it has started, not in the middle of it', async t => {
  let release, asked;
  const held = new Promise(resolve => { release = resolve; });
  const page = await open(t, {
    publicConfig: { ShowAwards: false }, bundle: (ids, index) => (index === 0 ? { hold: held } : undefined),
    opened(boot, server, socket) {
      void until(() => boot.requests.length, 'the code was never asked for').then(async () => {
        Object.assign(server.publicConfig, { ShowAwards: true });
        server.config++;
        socket.say('KeepAlive', { JeLive: '1.2.3-build123,start.1,start.0' });
        await wait(1000);
        asked = [...server.asked];
        release();
      });
    }
  });
  assert.deepEqual(asked, ['bootstrap'], 'only what it starts with');
  assert.equal(page.plugin.pluginConfig.ShowAwards, true);
});

test('what another tab was told while this page starts is taken over once it has started', async t => {
  let release, channel;
  const held = new Promise(resolve => { release = resolve; });
  const page = await open(t, {
    publicConfig: { ShowAwards: false }, bundle: (ids, index) => (index === 0 ? { hold: held } : undefined),
    beforeLoader: window => { window.BroadcastChannel = class { constructor() { channel = this; } postMessage() {} }; },
    opened(boot, server) {
      void until(() => boot.requests.length, 'the code was never asked for').then(() => {
        Object.assign(server.publicConfig, { ShowAwards: true });
        server.config++;
        // Jellyfin tells one tab only, and it was the other one.
        channel?.onmessage({ data: { session: `http://jellyfin.test/|${USER_A}`, stamp: '1.2.3-build123,start.1,start.0' } });
        release();
      });
    }
  });
  assert.ok(channel, 'the page hears the other tabs');
  assert.equal(page.plugin.pluginConfig.ShowAwards, true);
});

test('a page that another user got while its code was loading follows that user\'s changes', async t => {
  let release, server;
  const held = new Promise(resolve => { release = resolve; });
  const page = await open(t, {
    // The user before has counted further than the one who comes.
    counted: 9, settings: { RandomButtonEnabled: true }, bundle: (ids, index) => (index === 0 ? { hold: held } : undefined),
    opened(boot, state) {
      server = state;
      void until(() => (boot.requests.length && boot.plugin.userConfig?.settings) || null, 'the first user never came').then(() => {
        boot.setUser('user-b');
        server.user = 1;
        release();
      });
    }
  });
  assert.equal(page.plugin.currentSettings.randomButtonEnabled, true);
  server.settings = { RandomButtonEnabled: false };
  server.user = 2;
  page.push();
  await wait(2000);
  assert.equal(page.plugin.currentSettings.randomButtonEnabled, false);
});

test('after a switch of users the configuration is no older than the switch, and what differs is told', async t => {
  const page = await open(t, { publicConfig: { ShowAwards: false }, settings: { RandomButtonEnabled: true } });
  const told = follow(page, { name: 'random-button', config: ['ShowAwards'], settings: ['randomButtonEnabled'] });
  page.server.settings = { RandomButtonEnabled: false };
  page.admin({ ShowAwards: true });
  page.switchUser('user-b');
  await until(() => told.length || null, 'nothing was told');
  assert.equal(page.plugin.pluginConfig.ShowAwards, true);
  assert.deepEqual([told[0].config, told[0].settings.includes('randomButtonEnabled'), told[0].user], [['ShowAwards'], true, true]);
});

/** A page whose words say which language they are in, and Jellyfin's own translations, which its bundle keeps to itself. */
async function openIn(t, { own, seen, language = '', adminDefault = '', ...options } = {}) {
  const key = `${USER_A}-language`, asked = [];
  let page, tell;
  const translations = { get hello() { const lang = page.window.localStorage.getItem(key); asked.push(lang); return `hello in ${lang || 'the browser\'s language'}`; } };
  page = await open(t, { ...options, translations, publicConfig: { DefaultLanguage: adminDefault }, settings: { DisplayLanguage: language },
    storage: { ...(own !== undefined && { [key]: own }), ...(seen !== undefined && { [`JE_language_seen_${USER_A}`]: seen }) },
    opened(value) {
      page = value;
      page.culture = [];
      page.asking = options.asking ?? 0;
      const factories = { 7: () => 'something else', 61: 'function(e,t){t.q=new o.E({defaultOptions:{queries:{networkMode:"always"}}})}', 5898: 'function(e,t){t.Ay={translate:1,updateCurrentCulture:A}}' };
      const modules = { 61: { q: { isFetching: () => page.asking, clear() { assert.fail('Jellyfin does that itself'); } } }, 5898: { Mo: null, Ay: { updateCurrentCulture() { page.culture.push(`5898:${page.window.localStorage.getItem(key)}`); tell?.(); } } } };
      const require = Object.assign(id => modules[id] ?? assert.fail(`${id} is none of ours`), { m: factories });
      const installed = new Set();
      page.window.webpackChunk = { push([[chunk], , runtime]) { if (!installed.has(chunk)) runtime(require); installed.add(chunk); } }; // as webpack does
      page.window.Events = { on(target, name, callback) { assert.equal(target, page.document); assert.equal(name, 'LANGUAGE_CHANGE'); tell = callback; } };
      options.opened?.(value);
    } });
  const words = [];
  page.plugin.live.feature({ name: 'tab', words: true, apply() { words.push(page.plugin.translations.hello); } });
  return Object.assign(page, { words, kept: () => page.window.localStorage.getItem(key), inJellyfin(chosen) { page.window.localStorage.setItem(key, chosen); tell(); } });
}

test('a language chosen on another device is that of the open page: Jellyfin and every open part of JE say it, nothing is loaded again', async t => {
  const page = await openIn(t, { own: 'de', seen: 'de', language: 'de' });
  assert.equal(page.plugin.translations.hello, 'hello in de');
  assert.deepEqual(page.culture, [], 'nothing to do at the start');
  page.server.settings = { DisplayLanguage: 'pt-br' };
  page.server.revision = 'r1';
  page.server.user++;
  page.push();
  await until(() => page.words.length || null, 'no part was told');
  assert.equal(page.kept(), 'pt-BR');
  assert.deepEqual(page.culture, ['5898:pt-BR']);
  assert.deepEqual(page.words, ['hello in pt-BR'], 'once');
});

test('two languages with the same words are still two: what shows dates and numbers is drawn again for the new one, once', async t => {
  // Greek has no file of JE's, so it has the words of en.json, and so has American English.
  const page = await openIn(t, { own: 'el', seen: 'el', language: 'el' }), { plugin } = page;
  plugin.loadTranslations = async () => { plugin.translationsFor = page.kept(); return { hello: 'Hello' }; };
  Object.assign(plugin, { translations: await plugin.loadTranslations() });
  page.server.settings = { DisplayLanguage: 'en-US' };
  page.server.revision = 'r1';
  page.server.user++;
  page.push();
  await until(() => page.words.length || null, 'the page kept its Greek dates');
  assert.equal(page.kept(), 'en-US');
  page.inJellyfin('el');
  await until(() => page.words.length > 1 || null, 'the page kept its American dates');
  assert.deepEqual(page.words, ['Hello', 'Hello'], 'once for each change');
});

test('Jellyfin gets its language only when nothing it asked for is on its way: with a new one it forgets those requests, and what waits for them stays empty', async t => {
  const page = await openIn(t, { own: 'fr', seen: 'fr', language: 'de', asking: 2 });
  assert.equal(page.plugin.translations.hello, 'hello in de', 'JE does not wait');
  assert.deepEqual(page.culture, []);
  page.asking = 1;
  await new Promise(resolve => setTimeout(resolve, 130));
  assert.deepEqual(page.culture, []);
  page.asking = 0;
  await until(() => page.culture.length === 1);
  assert.deepEqual(page.culture, ['5898:de']);
});

test('a page that opens follows a language chosen on another device while it was closed, before it says anything', async t => {
  const drawn = [];
  const page = await openIn(t, { own: 'de', seen: 'de', language: 'fr', groups: [{ id: 'awards', modules: ['elsewhere/letterboxd.js'] }], modules: { 'elsewhere/letterboxd.js': JE => { JE.initializeLetterboxdLinksScript = () => drawn.push(JE.translations.hello); } } });
  assert.equal(page.kept(), 'fr');
  assert.equal(page.plugin.translations.hello, 'hello in fr');
  assert.deepEqual(page.culture, ['5898:fr']);
});

test('a language chosen in Jellyfin\'s own settings here stays, until the one in JE\'s settings changes again; JE says it at once too', async t => {
  const page = await openIn(t, { own: 'de', seen: 'de', language: 'de' });
  page.inJellyfin('it');
  await until(() => page.words.length || null, 'JE kept the old words');
  assert.deepEqual(page.words, ['hello in it']);
  assert.equal(page.kept(), 'it');

  const next = await openIn(t, { own: 'it', seen: 'de', language: 'de', adminDefault: 'de' });
  assert.equal(next.kept(), 'it');
  next.server.settings = { DisplayLanguage: 'es' };
  next.server.revision = 'r1';
  next.server.user++;
  next.push();
  await until(() => next.words.length || null);
  assert.equal(next.kept(), 'es', 'the newer choice');
});

test('other icons, or none, are other words: what shows them is drawn anew', async t => {
  const page = await open(t, { publicConfig: { UseIcons: true, IconStyle: 'emoji' } });
  const told = [];
  page.plugin.live.feature({ name: 'reviews', words: true, apply(change) { told.push(change.words); } });
  page.admin({ IconStyle: 'lucide' });
  page.push();
  await wait(2000);
  page.admin({ UseIcons: false });
  page.push();
  await wait(2000);
  page.admin({ ToastDuration: 5 });
  page.push();
  await wait(2000);
  assert.deepEqual(told, [true, true]);
});

test('the administrator\'s default language is followed by those who chose none, and by nobody else', async t => {
  // The server gives a user who saved nothing the administrator's values.
  const follows = await openIn(t, { own: 'de', seen: 'de', language: 'de', adminDefault: 'de' });
  follows.server.settings = { DisplayLanguage: 'fr' };
  follows.admin({ DefaultLanguage: 'fr' });
  follows.push();
  await until(() => follows.words.length || null);
  assert.equal(follows.kept(), 'fr');

  const chose = await openIn(t, { own: 'it', seen: 'de', language: 'de', adminDefault: 'de' });
  chose.server.settings = { DisplayLanguage: 'fr' };
  chose.admin({ DefaultLanguage: 'fr' });
  chose.push();
  await wait(2000);
  assert.equal(chose.kept(), 'it', 'chosen in Jellyfin');
  const before = await openIn(t, { own: 'it', language: 'de' });
  assert.equal(before.kept(), 'it', 'a browser from before this keeps what it shows');
});

test('a browser that has no language yet gets the user\'s, and a page without the user\'s settings changes none', async t => {
  assert.equal((await openIn(t, { language: 'fr' })).kept(), 'fr');
  const page = await openIn(t, { own: 'de', seen: 'de', language: 'de' });
  page.plugin.userConfig.settingsRevision = null;
  page.plugin.currentSettings.displayLanguage = 'fr';
  await page.plugin.live.changed(new Set(['displayLanguage']));
  assert.equal(page.kept(), 'de');
});

// The splash screen's script is in front of Jellyfin's first view, and most servers show no splash screen. The server says so in the
// script tag (BuildScriptTag), so those pages do not ask for it.
const SPLASH = { tag: 'splash="off"', real: [...TAB_MODULES, 'others/splashscreen.js'], html: '<div id="mainAnimatedPage"></div>' };
const splashScripts = page => page.scripts.filter(script => script.src.includes('/others/splashscreen.js')).length;
for (const [label, config, tag, scripts] of [
  ['is off', false, SPLASH.tag, 0],
  ['is on', true, '', 1],
  ['is on, and the tag is from an index.html written before it was', true, SPLASH.tag, 1],
  ['may be on: an older tag does not say', false, '', 1]
]) test(`the splash screen's script comes only to a page that may show it: it ${label}`, async t => {
  const page = await open(t, { ...SPLASH, tag, publicConfig: { EnableCustomSplashScreen: config } });
  assert.equal(splashScripts(page), scripts);
  assert.equal(page.document.documentElement.classList.contains('je-splash-booting'), false);
});

test('the splash screen switched on while a page is open: no splash over it, but other splashes are kept away as in a new page', async t => {
  const page = await open(t, { ...SPLASH, publicConfig: { EnableCustomSplashScreen: false } });
  const other = async () => {
    const loader = page.document.body.appendChild(Object.assign(page.document.createElement('div'), { id: 'page-loader' }));
    await wait(100);
    const stays = loader.isConnected;
    loader.remove();
    return stays;
  };
  assert.equal(await other(), true);
  for (let round = 0; round < 2; round++) {
    page.admin({ EnableCustomSplashScreen: true });
    page.push();
    await wait(2000);
    assert.equal(splashScripts(page), 1);
    assert.equal(page.document.querySelector('.je-loading'), null);
    assert.equal(await other(), false);
    page.admin({ EnableCustomSplashScreen: false });
    page.push();
    await wait(2000);
    assert.equal(await other(), true);
  }
});

test('no splash over a page that was there before the server had started: its script comes once the page runs, to keep others away', async t => {
  const shown = [];
  const page = await open(t, { ...SPLASH, tag: 'data-try="3"', publicConfig: { EnableCustomSplashScreen: true }, beforeLoader: window => {
    new window.MutationObserver(changes => { for (const { addedNodes } of changes) for (const node of addedNodes) if (node.classList?.contains('je-loading')) shown.push(node); }).observe(window.document, { childList: true, subtree: true });
  } });
  await wait(1000);
  assert.deepEqual(shown, []);
  assert.equal(splashScripts(page), 1);
  const loader = page.document.body.appendChild(Object.assign(page.document.createElement('div'), { id: 'page-loader' }));
  await wait(100);
  assert.equal(loader.isConnected, false);
});

test('the metadata icons come and go with their switch, the page marked for JE\'s own links with them, and never twice', async t => {
  const page = await open(t, { publicConfig: { MetadataIconsEnabled: false } });
  const sheets = () => ['head > link[id^="metadataIcons"]', 'html[data-je-metadata-icons]'].map(each => page.document.querySelectorAll(each).length);
  assert.deepEqual(sheets(), [0, 0]);
  for (let round = 0; round < 2; round++) {
    page.admin({ MetadataIconsEnabled: true });
    page.push();
    await wait(2000);
    assert.deepEqual(sheets(), [1, 1]);
    assert.match(page.document.getElementById('metadataIconsCss').href, /public-icon\.css/);
    page.admin({ MetadataIconsEnabled: false });
    page.push();
    await wait(2000);
    assert.deepEqual(sheets(), [0, 0]);
  }
});

// client/src/bootstrap/loader/page-wait.ts: Jellyfin is back with the page switched off before the loader has asked for it again.
test('a page of JE that is waited for and has been switched off meanwhile is not waited for any longer', async t => {
  const page = await open(t, {
    publicConfig: { CalendarPageEnabled: true, CalendarUseNativeTab: true }, translations: { calendar_title: 'Calendar' }, expectedConsoleErrors: [/Failed to load script 'fake\//],
    manifest: [...TAB_MODULES, 'fake/calendar-page-1.js'], groups: [{ id: 'calendar-page', modules: ['fake/calendar-page-1.js'] }], bundle: () => ({ fail: true }), file: name => (name.startsWith('fake/') ? 'error' : 'ok'),
    html: '<div id="fallbackPage" data-title="Page not found"><h1>Page not found</h1></div>'
  });
  const view = page.document.getElementById('fallbackPage');
  const shown = () => [view.getAttribute('data-title'), ...[...view.querySelectorAll('h1')].filter(heading => page.window.getComputedStyle(heading).display !== 'none').map(heading => heading.textContent)];
  await page.navigate('#/calendar');
  assert.deepEqual(shown(), ['Calendar', 'Calendar']);

  page.admin({ CalendarPageEnabled: false });
  page.push();
  await wait(2000);
  assert.equal(page.plugin.pluginConfig.CalendarPageEnabled, false);
  assert.deepEqual(shown(), ['Page not found', 'Page not found']);
});

test('a slow answer for the user before does not keep a change of the next user from the page', async t => {
  const page = await open(t, { counted: 1, settings: { RandomButtonEnabled: true } });
  let give;
  page.server.hold = new Promise(resolve => { give = resolve; });
  page.server.user = 2;
  page.push();
  await wait(100);
  assert.deepEqual(page.server.asked, ['bootstrap'], "the first user's refresh is on its way");
  const late = page.answer();
  page.server.hold = null;
  page.server.user = 5;
  page.switchUser('user-b');
  await wait(2000);
  page.server.settings = { RandomButtonEnabled: false };
  page.server.user = 6;
  page.push();
  await wait(2000);
  give(late);
  await wait(2000);
  page.push();
  page.socket.close(); page.socket.open();
  await wait(120_000);
  assert.equal(page.plugin.currentSettings.randomButtonEnabled, false);
});

test('settings the server could not read once are read again', async t => {
  const page = await open(t, { settings: { RandomButtonEnabled: true } });
  page.server.settings = { RandomButtonEnabled: false };
  page.server.revision = 'r1';
  page.server.user++;
  const good = page.answer(), bad = structuredClone(good);
  bad.UserSettings.Settings = null;
  bad.UserSettings.SettingsRevision = null;
  page.server.hold = Promise.resolve(bad);
  page.push();
  await wait(2000);
  page.server.hold = null;
  page.push();
  page.socket.close(); page.socket.open();
  await wait(10 * 60_000);
  assert.equal(page.plugin.currentSettings.randomButtonEnabled, false);
});
