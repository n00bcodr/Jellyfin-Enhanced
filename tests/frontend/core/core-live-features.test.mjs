import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveFeatures } from '../../../client/src/core/live.ts';
import { liveFixture } from '../helpers/live.mjs';

// client/src/core/live.ts: how a feature that starts and stops follows a change (docs/rewrite/live.md).
function switched(more = {}, on = true) {
  const { live, change, owns } = liveFixture(), log = [];
  const state = { on };
  const start = live.switched({
    name: 'clock', config: ['ClockEnabled', 'ClockStyle*'], enabled: () => state.on,
    start(undo) { log.push('start'); undo(() => { log.push('undo 1'); }); undo({ disconnect() { log.push('undo 2'); } }); undo({ teardown() { log.push('undo 3'); } }); undo(undefined); undo(7); },
    ...more
  });
  return { state, log, start, change, owns, live };
}

test('off, on and off again: each start is undone, last thing first', () => {
  const f = switched({}, false);
  f.start();
  assert.deepEqual(f.log, [], 'off: it does not start');
  f.state.on = true; f.change({ config: ['ClockEnabled'] });
  f.start();
  assert.deepEqual(f.log, ['start'], 'once, also when stage 6 comes by');
  f.state.on = false; f.change({ config: ['ClockEnabled'] });
  assert.deepEqual(f.log.splice(0), ['start', 'undo 3', 'undo 2', 'undo 1']);
  f.state.on = true; f.change({ config: ['ClockEnabled'] });
  assert.deepEqual(f.log, ['start']);
});

test('a setting of its own starts it anew; one it does not name is not its business', () => {
  const f = switched();
  f.start();
  f.change({ config: ['CalendarStyle'] });
  assert.deepEqual(f.log, ['start']);
  f.change({ config: ['ClockStyleColour'] });
  assert.deepEqual(f.log, ['start', 'undo 3', 'undo 2', 'undo 1', 'start']);
});

test('what can bring itself up to date is told only what concerns it, and is not taken away', () => {
  const told = [];
  const f = switched({ answers: true, start() { return change => { told.push([[...change.config], change.answers, change.words]); }; } });
  f.start();
  f.change({ config: ['ClockStyleColour', 'CalendarStyle'], words: true });
  f.change({ config: ['CalendarStyle'], answers: true });
  assert.deepEqual(told, [[['ClockStyleColour'], false, false], [[], true, false]]);
});

test('one thing that cannot be undone does not keep the rest from being undone', () => {
  const f = switched({ start(undo) { undo(() => { f.log.push('last'); }); undo(() => { throw new Error('stuck'); }); } });
  f.start(); f.state.on = false;
  assert.throws(() => f.change({ config: ['ClockEnabled'] }), /stuck/, 'and it is reported');
  assert.deepEqual(f.log, ['last']);
});

test('a document is a feature\'s own only while the feature runs', () => {
  const f = switched({ documents: ['hiddenContent'] }, false);
  assert.equal(f.owns('hiddenContent'), false);
  f.state.on = true; f.start();
  assert.equal(f.owns('hiddenContent'), true);
  assert.equal(f.owns('bookmark'), false);
});

test('what the change itself brought to the page has nothing to take over', () => {
  const failed = [], features = createLiveFeatures((name, error) => { failed.push(error); }), log = [];
  const change = more => ({ config: new Set(['ClockEnabled']), settings: new Set(), documents: new Set(), stored: {}, answers: false, words: false, user: false, ...more });
  let on = false;
  const start = features.switched({ name: 'clock', config: ['ClockEnabled'], enabled: () => on, start: () => { log.push('clock starts'); } });
  const both = (between, more) => { features.announce(change(more), true); between(); features.announce(change(more), false); return log.splice(0); };
  on = true;
  assert.deepEqual(both(() => { start(); features.feature({ name: 'late', config: ['Clock*'], apply: () => { log.push('late'); } }); }), ['clock starts'], 'started once, by the loader');
  assert.deepEqual(both(() => {}), ['clock starts', 'late'], 'the next change is theirs like any other');
  assert.deepEqual(both(() => { features.feature({ name: 'late', words: true, apply: () => { log.push('words'); } }); }, { words: true }), ['clock starts', 'words'], 'other words may have come after it began');
  assert.deepEqual(failed, []);
});

test('a feature whose start fails is off, with nothing of it left, and the next change starts it', () => {
  let broken = true;
  const f = switched({ start(undo) { f.log.push('start'); undo(() => { f.log.push('undone'); }); if (broken) throw new Error('no page yet'); return () => { f.log.push('refreshed'); }; } });
  assert.throws(() => f.start(), /no page yet/);
  assert.deepEqual(f.log.splice(0), ['start', 'undone']);
  broken = false; f.change({ config: ['ClockStyleColour'] });
  assert.deepEqual(f.log.splice(0), ['start']);
  f.state.on = false; f.change({ config: ['ClockEnabled'] });
  broken = true; f.state.on = true; f.log.length = 0;
  assert.throws(() => f.change({ config: ['ClockEnabled'] }), /no page yet/);
  broken = false; f.log.length = 0; f.change({ config: ['ClockStyleColour'] });
  assert.deepEqual(f.log, ['start'], 'not the refresh of the time before');
});
