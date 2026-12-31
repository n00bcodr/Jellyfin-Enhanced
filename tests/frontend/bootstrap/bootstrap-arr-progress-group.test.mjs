// The arr-progress group (download ring and arrival pickup) loads at boot for administrators only, and only when the
// server has the ring or arrival pickup on (the public config's derived ArrProgressActive / ArrArrivalActive); its
// stage-6 initializer runs then. Everyone else never downloads it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { manifestModules, rawGroups } from '../helpers/eval-reads.mjs';
import { TAB_MODULES, bootLoader, defines } from '../helpers/loader-harness.mjs';

const OFF = { ArrProgressActive: false, ArrArrivalActive: false, ArrSearchEnabled: false };

/** A cold Home load with the real manifest and groups file. */
async function boot(t, publicConfig, { isAdmin = false }) {
  const b = bootLoader(t, { manifest: manifestModules(), groups: rawGroups(), real: TAB_MODULES, admin: isAdmin,
    publicConfig: { ...OFF, ...publicConfig },
    modules: { 'arr/progress/progress-styles.js': defines('initializeArrProgress') } });
  await b.booted();
  return { loaded: b.asked.flatMap(list => list.split(',')), inits: b.log.filter(entry => entry === 'init:initializeArrProgress') };
}

test('an administrator gets the group, and its initializer runs, when the ring or arrival pickup is on', async t => {
  for (const config of [{ ArrProgressActive: true }, { ArrArrivalActive: true }, { ArrProgressActive: true, ArrArrivalActive: true }]) {
    const { loaded, inits } = await boot(t, config, { isAdmin: true });
    assert.ok(loaded.includes('arr-progress'), JSON.stringify(config));
    assert.equal(inits.length, 1, JSON.stringify(config));
  }
});

test('a non-administrator, or a server with both off, never loads it', async t => {
  const cases = [
    [{ ArrProgressActive: true, ArrArrivalActive: true }, { isAdmin: false }],
    [{ ArrProgressActive: true, ArrArrivalActive: true }, {}],
    [{ ArrProgressActive: false, ArrArrivalActive: false, ArrSearchEnabled: true }, { isAdmin: true }],
    [{}, { isAdmin: true }],
  ];
  for (const [config, settings] of cases) {
    const { loaded, inits } = await boot(t, config, settings);
    assert.ok(!loaded.includes('arr-progress'), JSON.stringify([config, settings]));
    assert.equal(inits.length, 0);
  }
});
