import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, loadKeyCombo, plain } from '../helpers/harness.mjs';

function setup(t, disabled = false, pluginShortcuts = [{ Name: 'CycleAudioTracks', Key: 'A' }]) {
  const actions = [], saves = [];
  const h = createHarness({ html: '<video></video><input id="typing"><div id="help"><div><kbd tabindex="0" class="shortcut-key" data-action="CycleAudioTracks">A</kbd><button class="shortcut-toggle" data-action="CycleAudioTracks"></button></div><div></div></div>',
    JE: { pluginConfig: { DisableAllShortcuts: disabled }, currentSettings: {}, state: { activeShortcuts: { CycleAudioTracks: 'A', CycleSubtitleTracks: 'S', GoToHome: 'H', JumpToPercentage: '' } },
      userConfig: { shortcuts: { Shortcuts: [] } }, t: key => key, saveUserSettings: (...args) => saves.push(args),
      isVideoPage: () => true, cycleAudioTrack: () => actions.push('audio'), cycleSubtitleTrack: () => actions.push('subtitle'),
      showEnhancedPanel: () => actions.push('panel'),
      injectGlobalStyles() {}, addPluginMenuButton() {}, addUserMenuLink() {}, addRandomButton() {}, applySavedStylesWhenReady() {},
      helpers: { createObserver() {}, throttle: fn => fn, onBodyMutation() {} } } });
  t.after(() => h.close());
  loadKeyCombo(h); h.load('enhanced/events.js'); h.load('enhanced/settingspanel/ui-panel-shortcut-editor.js');
  h.JE.internals.enhancedUi.wireShortcutEditor({ help: h.document.getElementById('help'), pluginShortcuts, primaryAccentColor: 'blue', kbdBackground: 'black' });
  const key = h.document.querySelector('kbd');
  const press = (target, name, modifiers = {}) => { const event = new h.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...modifiers }); target.dispatchEvent(event); return event; };
  return { ...h, actions, saves, key, press };
}

for (const [key, modifiers] of [['k', {}], ['ArrowLeft', {}], [' ', {}], ['Enter', {}], ['n', { shiftKey: true }]]) {
  test(`shortcut editor rejects reserved player key ${key} ${JSON.stringify(modifiers)}`, t => {
    const h = setup(t); h.key.focus(); h.press(h.key, key, modifiers);
    assert.equal(h.JE.state.activeShortcuts.CycleAudioTracks, 'A'); assert.equal(h.saves.length, 0);
    assert.ok(h.key.classList.contains('shake-error'));
  });
}

test('editor rejects conflicts and modifier-only input, disables with Delete and restores with Backspace', t => {
  const h = setup(t); h.key.focus(); h.press(h.key, 's'); h.press(h.key, 'Control');
  assert.equal(h.saves.length, 0);
  h.press(h.key, 'Delete'); assert.equal(h.JE.state.activeShortcuts.CycleAudioTracks, '');
  assert.equal(h.JE.userConfig.shortcuts.Shortcuts[0].Key, '');
  h.key.focus(); h.press(h.key, 'Backspace');
  assert.equal(h.JE.state.activeShortcuts.CycleAudioTracks, 'A'); assert.equal(h.JE.userConfig.shortcuts.Shortcuts.length, 0);
});

// A page reload rebuilds the bindings from the plugin defaults and the user's saved shortcuts.json.
for (const [label, press, expected] of [['rebinding', 'q', 'Q'], ['disabling', 'Delete', '']]) {
  test(`shortcut ${label} saved by the editor overrides the plugin default after a reload`, t => {
    const h = setup(t); h.key.focus(); h.press(h.key, press);
    const [file, saved] = h.saves.at(-1); assert.equal(file, 'shortcuts.json');
    const reloaded = createHarness({ JE: { pluginConfig: { Shortcuts: [{ Name: 'CycleAudioTracks', Key: 'A' }, { Name: 'GoToHome', Key: 'H' }] }, userConfig: { shortcuts: plain(saved) } } });
    t.after(() => reloaded.close());
    reloaded.load('tags/rating-sources.js'); reloaded.load('enhanced/config.js'); reloaded.JE.initializeShortcuts();
    assert.equal(reloaded.JE.state.activeShortcuts.CycleAudioTracks, expected);
    assert.equal(reloaded.JE.state.activeShortcuts.GoToHome, 'H', 'bindings the user never changed keep the plugin default');
  });
}

test('shortcuts that did not come with the start-up answers are asked for once, and work without the settings being opened', async t => {
  const mine = { Shortcuts: [{ Name: 'GoToHome', Key: 'Q' }] }, turn = () => new Promise(resolve => setTimeout(resolve, 0));
  async function start(shortcuts, answer) {
    const asked = [], h = setup(t); h.load('tags/rating-sources.js'); h.load('enhanced/config.js');
    Object.assign(h.window.ApiClient ??= {}, { getCurrentUserId: () => 'user-a', getUrl: path => path, ajax: request => { asked.push(request.url.replace(/\?.*/, '')); return answer(); } });
    h.JE.pluginConfig.Shortcuts = [{ Name: 'GoToHome', Key: 'H' }]; h.JE.userConfig = { shortcuts }; h.JE.state.activeShortcuts = {}; h.JE.toast = () => {};
    h.JE.initializeShortcuts(); h.JE.initializeEnhancedScript(); await turn();
    h.JE.initializeEnhancedScript(); await turn();
    return { ...h, asked, home: () => h.JE.state.activeShortcuts.GoToHome };
  }
  const there = await start(mine, async () => mine);
  assert.deepEqual([there.home(), there.asked], ['Q', []], 'they came: nobody is asked');
  const missing = await start(null, async () => mine);
  assert.deepEqual(missing.asked, ['/JellyfinEnhanced/user-settings/user-a/shortcuts.json']);
  assert.equal(missing.press(missing.document.body, 'q').defaultPrevented, true); assert.equal(missing.window.location.hash, '#/home.html');
  assert.deepEqual(plain(missing.JE.userConfig.shortcuts), mine, 'the editor has them too');
  for (const answer of [async () => { throw new Error('unreadable'); }, async () => ({ Shortcuts: null }), async () => null]) {
    const damaged = await start(null, answer);
    assert.deepEqual([damaged.home(), damaged.asked.length, damaged.JE.userConfig.shortcuts], ['H', 1, null], 'the administrator\'s keys, and none can be saved over the others');
  }
  // Somebody else has signed in before the answer; theirs did not come either.
  let give; const left = await start(null, () => new Promise(resolve => { give = resolve; })), late = give;
  left.JE.userConfig = { shortcuts: null }; left.document.dispatchEvent(new left.window.CustomEvent('je:user-data-loaded'));
  late(mine); await turn();
  assert.deepEqual([left.home(), left.JE.userConfig.shortcuts, left.asked.length], ['H', null, 2]);
  give({ Shortcuts: [{ Name: 'GoToHome', Key: 'X' }] }); await turn();
  assert.equal(left.home(), 'X');
});

test('actual player capture listener suppresses host defaults and ignores track auto-repeat', t => {
  const h = setup(t); let hostCalls = 0;
  h.document.addEventListener('keydown', () => hostCalls++);
  h.JE.initializeEnhancedScript();
  assert.equal(h.press(h.document.body, 'a').defaultPrevented, true);
  h.press(h.document.body, 'a', { repeat: true });
  assert.deepEqual(h.actions, ['audio']); assert.equal(hostCalls, 0);
  h.document.getElementById('typing').focus(); h.press(h.document.getElementById('typing'), 'a');
  assert.equal(hostCalls, 1); assert.deepEqual(h.actions, ['audio']);
});

test('editor-created combined-modifier shortcut executes through actual playback handler', t => {
  const h = setup(t); h.key.focus(); h.press(h.key, 'z', { ctrlKey: true, shiftKey: true });
  assert.equal(h.saves.length, 1);
  h.JE.initializeEnhancedScript(); h.document.body.focus();
  h.press(h.document.body, 'z', { ctrlKey: true, shiftKey: true });
  assert.deepEqual(h.actions, ['audio']);
});

// Admin-typed bindings may list modifiers in any order; they must keep matching the runtime combo.
for (const [stored, key, modifiers] of [['Shift+Ctrl+Z', 'Z', { ctrlKey: true, shiftKey: true }], ['Ctrl+Shift+z', 'Z', { ctrlKey: true, shiftKey: true }],
  ['Shift+Alt+Meta+Ctrl+Q', 'Q', { metaKey: true, ctrlKey: true, altKey: true, shiftKey: true }], ['Ctrl++', '+', { ctrlKey: true }]]) {
  test(`stored shortcut ${stored} matches whatever its modifier order`, t => {
    const h = setup(t); h.JE.state.activeShortcuts.CycleAudioTracks = stored;
    h.JE.initializeEnhancedScript(); h.document.body.focus();
    h.press(h.document.body, key, { ...modifiers, altKey: !modifiers.altKey });
    assert.deepEqual(h.actions, []);
    h.press(h.document.body, key, modifiers);
    assert.deepEqual(h.actions, ['audio']);
  });
}

// The conflict check must see a stored binding the key listener would fire for the same press.
for (const stored of ['Shift+Ctrl+S', 'Ctrl+Shift+s']) {
  test(`shortcut editor rejects a combo that collides with stored ${stored}`, t => {
    const h = setup(t); h.JE.state.activeShortcuts.CycleSubtitleTracks = stored;
    h.key.focus(); h.press(h.key, 'S', { ctrlKey: true, shiftKey: true });
    assert.equal(h.JE.state.activeShortcuts.CycleAudioTracks, 'A'); assert.equal(h.saves.length, 0);
    assert.ok(h.key.classList.contains('shake-error'));
  });
}

test('administrator disabling shortcuts leaves panel key available but player bindings inactive', t => {
  const h = setup(t, true); h.JE.initializeEnhancedScript();
  h.press(h.document.body, 'a'); h.press(h.document.body, '?');
  assert.deepEqual(h.actions, ['panel']);
  h.key.focus(); h.press(h.key, 'z'); assert.equal(h.saves.length, 0);
});

// Upstream 0a221cbc: it ships without a key.
test('Turn Subtitles Off does nothing until it has a key, then acts once however long the key is held', t => {
  const h = setup(t); h.JE.turnSubtitlesOff = () => h.actions.push('off'); h.JE.state.activeShortcuts.TurnSubtitlesOff = '';
  h.JE.initializeEnhancedScript();
  assert.equal(h.press(h.document.body, 'x').defaultPrevented, false);
  h.JE.state.activeShortcuts.TurnSubtitlesOff = 'X';
  assert.equal(h.press(h.document.body, 'x').defaultPrevented, true);
  assert.equal(h.press(h.document.body, 'x', { repeat: true }).defaultPrevented, true);
  h.press(h.document.body, 's');
  assert.deepEqual(h.actions, ['off', 'subtitle']);
});

// Upstream 533614b8: [ and ] are player shortcuts that nudge the subtitle offset by 0.1 s.
test('[ and ] nudge the subtitle offset through the player, only on the video page', t => {
  const h = setup(t); const nudges = []; let onVideo = true;
  h.JE.adjustSubtitleOffset = delta => nudges.push(delta); h.JE.isVideoPage = () => onVideo;
  Object.assign(h.JE.state.activeShortcuts, { DecreaseSubtitleOffset: '[', IncreaseSubtitleOffset: ']' });
  h.JE.initializeEnhancedScript();
  assert.equal(h.press(h.document.body, ']').defaultPrevented, true);
  assert.equal(h.press(h.document.body, '[').defaultPrevented, true);
  assert.deepEqual(nudges, [0.1, -0.1]);
  onVideo = false;
  assert.equal(h.press(h.document.body, ']').defaultPrevented, false);
  assert.deepEqual(nudges, [0.1, -0.1]);
});

for (const [action, stored] of [['DecreaseSubtitleOffset', '['], ['IncreaseSubtitleOffset', ']'], ['TurnSubtitlesOff', '']]) {
  test(`${action} is a player action: it cannot take a key Jellyfin's player uses, and can be rebound`, t => {
    const h = setup(t);
    h.key.dataset.action = action; h.JE.state.activeShortcuts[action] = stored;
    h.key.focus(); h.press(h.key, 'k');
    assert.equal(h.saves.length, 0); assert.ok(h.key.classList.contains('shake-error'));
    h.key.focus(); h.press(h.key, 'q');
    assert.equal(h.JE.state.activeShortcuts[action], 'Q'); assert.equal(h.saves.length, 1);
  });
}

test('a set key leaves Waiting although the panel keeps focus inside it, and ? is never bound (upstream 44800bff)', async t => {
  const h = setup(t); const help = h.document.getElementById('help'); help.tabIndex = -1;
  // The panel's focus guard (ui-panel.ts): focus that leaves the panel for nothing returns to the key.
  const guard = e => { if (!help.contains(e.relatedTarget)) queueMicrotask(() => h.key.focus()); };
  help.addEventListener('focusout', guard); t.after(() => help.removeEventListener('focusout', guard));
  const settle = () => new Promise(done => setTimeout(done, 0));
  for (const modifiers of [{}, { shiftKey: true }]) {
    h.key.focus(); h.press(h.key, '?', modifiers);
    assert.equal(h.saves.length, 0); assert.ok(h.key.classList.contains('shake-error'));
  }
  h.press(h.key, 'q'); await settle();
  assert.equal(h.JE.state.activeShortcuts.CycleAudioTracks, 'Q');
  assert.equal(h.key.textContent, 'Q'); assert.notEqual(h.document.activeElement, h.key);
  h.key.focus(); h.press(h.key, 'Delete'); await settle();
  assert.equal(h.key.textContent, 'panel_shortcuts_disabled'); assert.notEqual(h.document.activeElement, h.key);
});

// The panel wraps Tab at its ends and closes on Escape: Tab must reach it, Escape only leaves the key.
for (const action of ['GoToHome', 'CycleAudioTracks']) {
  test(`Tab moves on from ${action} and Escape cancels; neither is saved as its key`, t => {
    const h = setup(t); const help = h.document.getElementById('help'); help.tabIndex = -1;
    h.key.dataset.action = action;
    const before = plain(h.JE.state.activeShortcuts); const seen = [];
    h.document.addEventListener('keydown', e => seen.push(e.key));
    h.key.focus();
    for (const modifiers of [{}, { shiftKey: true }]) assert.equal(h.press(h.key, 'Tab', modifiers).defaultPrevented, false);
    assert.deepEqual(seen, ['Tab', 'Tab'], 'the panel sees Tab');
    assert.equal(h.press(h.key, 'Escape').defaultPrevented, true);
    assert.deepEqual(seen, ['Tab', 'Tab'], 'Escape does not close the panel');
    assert.notEqual(h.document.activeElement, h.key); assert.equal(h.key.textContent, before[action]);
    assert.deepEqual(plain(h.JE.state.activeShortcuts), before); assert.equal(h.saves.length, 0);
    assert.equal(h.key.classList.contains('shake-error'), false);
  });
}

test('a Tab saved as a shortcut by an earlier version no longer takes the key', t => {
  const h = setup(t); h.JE.state.activeShortcuts.CycleAudioTracks = 'Tab'; h.JE.state.activeShortcuts.CycleSubtitleTracks = 'Shift+Tab';
  h.JE.initializeEnhancedScript(); h.document.body.focus();
  assert.equal(h.press(h.document.body, 'Tab').defaultPrevented, false);
  assert.equal(h.press(h.document.body, 'Tab', { shiftKey: true }).defaultPrevented, false);
  assert.deepEqual(h.actions, []);
  h.JE.state.activeShortcuts.CycleAudioTracks = 'Escape'; h.JE.state.activeShortcuts.GoToDashboard = 'Escape';
  assert.equal(h.press(h.document.body, 'Escape').defaultPrevented, false);
  assert.deepEqual(h.actions, []);
});

test('restoring a default key that another action took meanwhile is refused; a key two defaults share is not', t => {
  const defaults = [{ Name: 'CycleAudioTracks', Key: 'A' }, { Name: 'GoToHome', Key: 'H' }, { Name: 'PlayRandomItem', Key: 'R' }, { Name: 'ResetPlaybackSpeed', Key: 'R' }];
  const h = setup(t, false, defaults);
  Object.assign(h.JE.state.activeShortcuts, { CycleAudioTracks: 'X', GoToHome: 'A', PlayRandomItem: 'R', ResetPlaybackSpeed: '' });
  h.JE.userConfig.shortcuts.Shortcuts.push({ Name: 'CycleAudioTracks', Key: 'X' }, { Name: 'GoToHome', Key: 'A' }, { Name: 'ResetPlaybackSpeed', Key: '' });
  h.key.focus(); h.press(h.key, 'Backspace');
  assert.equal(h.JE.state.activeShortcuts.CycleAudioTracks, 'X'); assert.equal(h.saves.length, 0);
  assert.ok(h.key.classList.contains('shake-error'));
  // The enable button restores the default too.
  h.key.blur(); h.JE.state.activeShortcuts.CycleAudioTracks = ''; h.key.classList.remove('shake-error');
  h.document.querySelector('.shortcut-toggle').click();
  assert.equal(h.JE.state.activeShortcuts.CycleAudioTracks, ''); assert.equal(h.saves.length, 0);
  assert.ok(h.key.classList.contains('shake-error'));
  h.key.dataset.action = 'ResetPlaybackSpeed'; h.key.focus(); h.press(h.key, 'Backspace');
  assert.equal(h.JE.state.activeShortcuts.ResetPlaybackSpeed, 'R'); assert.equal(h.saves.length, 1);
});

test('the number keys are taken while they jump to a percentage, and one press never does both', t => {
  const h = setup(t); const jumps = []; h.JE.jumpToPercentage = percent => jumps.push(percent);
  h.JE.state.activeShortcuts.JumpToPercentage = '0-9';
  h.key.focus(); h.press(h.key, '5');
  assert.equal(h.JE.state.activeShortcuts.CycleAudioTracks, 'A'); assert.equal(h.saves.length, 0);
  h.press(h.key, '5', { ctrlKey: true });
  assert.equal(h.JE.state.activeShortcuts.CycleAudioTracks, 'Ctrl+5');
  // Free once the jump is off.
  h.JE.state.activeShortcuts.JumpToPercentage = ''; h.key.focus(); h.press(h.key, '7');
  assert.equal(h.JE.state.activeShortcuts.CycleAudioTracks, '7');
  // Saved by an earlier version: the action runs, without the jump.
  h.JE.state.activeShortcuts.JumpToPercentage = '0-9';
  h.JE.state.activeShortcuts.CycleAudioTracks = '5';
  h.JE.initializeEnhancedScript(); h.document.body.focus(); h.press(h.document.body, '5'); h.press(h.document.body, '6');
  assert.deepEqual(h.actions, ['audio']); assert.deepEqual(jumps, [60]);
  // The same for an action that works everywhere: neither the jump nor Jellyfin's own seek follows it.
  Object.assign(h.JE.state.activeShortcuts, { CycleAudioTracks: 'A', GoToDashboard: '5' });
  h.JE.toast = () => {};
  let others = 0; h.document.body.addEventListener('keydown', () => { others++; });
  assert.equal(h.press(h.document.body, '5').defaultPrevented, true);
  assert.deepEqual(jumps, [60]); assert.equal(others, 0);
});

test('the jump to a percentage is not switched on again while another action has a number key', t => {
  const defaults = [{ Name: 'CycleAudioTracks', Key: 'A' }, { Name: 'JumpToPercentage', Key: '0-9' }];
  const h = setup(t, false, defaults);
  Object.assign(h.JE.state.activeShortcuts, { CycleAudioTracks: '5', JumpToPercentage: '' });
  h.document.querySelector('.shortcut-toggle').dataset.action = 'JumpToPercentage';
  h.document.querySelector('.shortcut-toggle').click();
  assert.equal(h.JE.state.activeShortcuts.JumpToPercentage, ''); assert.equal(h.saves.length, 0);
  h.JE.state.activeShortcuts.CycleAudioTracks = 'A';
  h.document.querySelector('.shortcut-toggle').click();
  assert.equal(h.JE.state.activeShortcuts.JumpToPercentage, '0-9');
});
